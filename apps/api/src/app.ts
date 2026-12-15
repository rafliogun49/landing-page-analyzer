import { analyzeRequestSchema, normalizeUrl, UNREADABLE_MESSAGES, type AnalysisEvent } from "@lpa/shared";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Bindings, Deps, Env } from "./deps";
import { runAnalysis } from "./analysis";
import { buildOutline, MIN_WORDS } from "./outline";
import { looksBlocked } from "./render-page";
import { runVisualRead } from "./visual-read";
import { realDeps } from "./real-deps";

/** Step still stubbed until its ticket lands: Evidence check (#8). */
const stubStep = async (send: (e: AnalysisEvent) => Promise<void>, name: "check", label: string) => {
  await send({ event: "step", data: { name, status: "active" } });
  await send({ event: "step", data: { name, status: "done", detail: label } });
};

const DEFAULT_RETRY_MS = 20_000;
const BUSY_MESSAGE = "We're busy analyzing other pages right now. Please try again in a minute.";

/** Builds the Hono app. Deps are created per request from the Worker bindings, so tests can inject fakes. */
export function createApp(makeDeps: (env: Bindings) => Deps = realDeps) {
  const app = new Hono<Env>();

  app.post("/api/analyze", async (c) => {
    const parsed = analyzeRequestSchema.safeParse(await c.req.json().catch(() => null));
    const url = parsed.success ? normalizeUrl(parsed.data.url) : null;
    if (!url) return c.json({ error: "Enter a full page address, like https://yourbusiness.com/offer" }, 400);

    const deps = makeDeps(c.env);

    const id = crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO analyses (id, url, status) VALUES (?, ?, 'running')").bind(id, url).run();

    return streamSSE(
      c,
      async (stream) => {
        const send = (e: AnalysisEvent) => stream.writeSSE({ event: e.event, data: JSON.stringify(e.data) });
        await send({ event: "step", data: { name: "load", status: "active" } });
        const started = Date.now();
        let rendered = await deps.renderer.render(url);
        if (rendered.kind === "rate_limited") {
          const wait = rendered.retryAfterMs ?? DEFAULT_RETRY_MS;
          await send({ event: "step", data: { name: "load", status: "active", detail: "Our browser is busy, retrying…" } });
          await deps.sleep(wait);
          rendered = await deps.renderer.render(url);
          if (rendered.kind === "rate_limited") {
            await c.env.DB.prepare("UPDATE analyses SET status = 'error' WHERE id = ?").bind(id).run();
            await send({ event: "error", data: { message: BUSY_MESSAGE } });
            return;
          }
        }
        const unreadable =
          rendered.kind === "unreadable"
            ? rendered.reason
            : rendered.kind === "rendered" && looksBlocked(rendered.page)
              ? "blocked"
              : null;
        if (unreadable) {
          await c.env.DB.prepare("UPDATE analyses SET status = 'unreadable', unreadable_reason = ? WHERE id = ?")
            .bind(unreadable, id)
            .run();
          await send({ event: "unreadable", data: { reason: unreadable, message: UNREADABLE_MESSAGES[unreadable].message } });
          return;
        }
        if (rendered.kind !== "rendered") return;
        const seconds = ((Date.now() - started) / 1000).toFixed(1);
        await send({ event: "step", data: { name: "load", status: "done", detail: `Loaded in ${seconds} s` } });
        const { first, tiles } = rendered.page.screenshots;
        await send({ event: "screenshot", data: { first, tiles, page: rendered.page.page } });

        await send({ event: "step", data: { name: "read", status: "active" } });
        const outline = buildOutline(rendered.page);
        const { sections, words, buttons } = outline.counts;
        if (words < MIN_WORDS) {
          const message = `This page has only ${words} ${words === 1 ? "word" : "words"} of visible text, which is too little to judge honestly. A page needs at least ${MIN_WORDS} words for us to give it a score.`;
          await c.env.DB.prepare("UPDATE analyses SET status = 'unreadable', unreadable_reason = 'too_little_content' WHERE id = ?")
            .bind(id)
            .run();
          await send({ event: "unreadable", data: { reason: "too_little_content", message } });
          return;
        }
        const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
        await send({
          event: "step",
          data: { name: "read", status: "done", detail: `${plural(sections, "section")}, ${plural(words, "word")}, ${plural(buttons, "button")}` },
        });

        await send({ event: "step", data: { name: "look", status: "active" } });
        const visualRead = await runVisualRead(deps.openrouter, c.env.DB, id, rendered.page, c.req.raw.signal, deps.modelTimeoutMs);
        await send({
          event: "step",
          data: { name: "look", status: "done", detail: visualRead ? "Looked at the design" : "Couldn't look at the design" },
        });

        await send({ event: "step", data: { name: "analyze", status: "active" } });
        const outcome = await runAnalysis(deps.openrouter, c.env.DB, id, outline, c.req.raw.signal, deps.modelTimeoutMs, visualRead);
        if (outcome.kind === "failed") {
          await c.env.DB.prepare("UPDATE analyses SET status = 'error' WHERE id = ?").bind(id).run();
          await send({ event: "error", data: { message: "We couldn't finish analyzing this page. Please try again in a minute." } });
          return;
        }
        if (outcome.kind === "insufficient_content") {
          await c.env.DB.prepare("UPDATE analyses SET status = 'unreadable', unreadable_reason = 'insufficient_content' WHERE id = ?")
            .bind(id)
            .run();
          await send({ event: "unreadable", data: { reason: "insufficient_content", message: outcome.reason } });
          return;
        }
        const { summary, score, issues } = outcome.result;
        await send({ event: "step", data: { name: "analyze", status: "done", detail: "Analyzed against the Primary Action" } });
        await send({ event: "summary", data: summary });
        await send({ event: "score", data: score });
        for (const issue of issues) await send({ event: "issue", data: issue });

        await stubStep(send, "check", "Checked evidence");
        const status = stream.aborted ? "error" : "done";
        await c.env.DB.prepare("UPDATE analyses SET status = ?, score = ?, result_json = ? WHERE id = ?")
          .bind(status, score.score, JSON.stringify(outcome.result), id)
          .run();
        if (!stream.aborted) await send({ event: "done", data: {} });
      },
      async (_err, stream) => {
        await c.env.DB.prepare("UPDATE analyses SET status = 'error' WHERE id = ?").bind(id).run();
        await stream.writeSSE({ event: "error", data: JSON.stringify({ message: "Something went wrong." }) });
      },
    );
  });

  return app;
}
