import { analyzeRequestSchema, normalizeUrl, UNREADABLE_MESSAGES, type AnalysisEvent, type AnalysisStatus } from "@lpa/shared";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Bindings, Deps, Env } from "./deps";
import { runAnalysis } from "./analysis";
import { checkEvidence } from "./evidence";
import { buildOutline, MIN_WORDS } from "./outline";
import { looksBlocked } from "./render-page";
import { runVisualRead } from "./visual-read";
import { realDeps } from "./real-deps";

const DEFAULT_RETRY_MS = 20_000;
const FAILED_MESSAGE = "The AI models couldn't finish analyzing this page. Please try again shortly.";
const BUSY_MESSAGE = "We're busy analyzing other pages right now. Please try again in a minute.";

/** Sets an analysis row's status; `unreadableReason` is stored only for Unreadable pages. */
async function setStatus(db: D1Database, id: string, status: AnalysisStatus, extra: { unreadableReason?: string; score?: number; resultJson?: string } = {}) {
  await db
    .prepare("UPDATE analyses SET status = ?, unreadable_reason = ?, score = ?, result_json = ? WHERE id = ?")
    .bind(status, extra.unreadableReason ?? null, extra.score ?? null, extra.resultJson ?? null, id)
    .run();
}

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
            await setStatus(c.env.DB, id, "error");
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
          await setStatus(c.env.DB, id, "unreadable", { unreadableReason: unreadable });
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
          await setStatus(c.env.DB, id, "unreadable", { unreadableReason: "too_little_content" });
          await send({ event: "unreadable", data: { reason: "too_little_content", message } });
          return;
        }
        const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
        await send({
          event: "step",
          data: { name: "read", status: "done", detail: `${plural(sections, "section")}, ${plural(words, "word")}, ${plural(buttons, "button")}` },
        });

        const timing = { timeoutMs: deps.modelTimeoutMs, budgetMs: deps.chainBudgetMs };
        await send({ event: "step", data: { name: "look", status: "active" } });
        const shots = 1 + rendered.page.screenshots.tiles.length;
        const visualRead = await runVisualRead(deps.openrouter, c.env.DB, id, rendered.page, c.req.raw.signal, timing);
        await send({
          event: "step",
          data: { name: "look", status: "done", detail: visualRead ? `Looked at ${plural(shots, "screenshot")}` : "Couldn't look at the design" },
        });

        await send({ event: "step", data: { name: "analyze", status: "active" } });
        const outcome = await runAnalysis(deps.openrouter, c.env.DB, id, outline, c.req.raw.signal, timing, visualRead);
        if (outcome.kind === "failed") {
          await setStatus(c.env.DB, id, "error");
          await send({ event: "error", data: { message: FAILED_MESSAGE } });
          return;
        }
        if (outcome.kind === "insufficient_content") {
          await setStatus(c.env.DB, id, "unreadable", { unreadableReason: "insufficient_content" });
          await send({ event: "unreadable", data: { reason: "insufficient_content", message: outcome.reason } });
          return;
        }
        await send({ event: "step", data: { name: "analyze", status: "done", detail: "Analyzed against the Primary Action" } });

        // Evidence check: only Issues whose quote is on the page survive; one retry if fewer than 3 do.
        await send({ event: "step", data: { name: "check", status: "active" } });
        const MIN_ISSUES = 3;
        let analysis = outcome.result;
        let check = checkEvidence(rendered.page, analysis.issues);
        if (check.checked.length < MIN_ISSUES) {
          const retry = await runAnalysis(deps.openrouter, c.env.DB, id, outline, c.req.raw.signal, timing, visualRead, check.failedQuotes);
          if (retry.kind === "analysis") {
            const retryCheck = checkEvidence(rendered.page, retry.result.issues);
            if (retryCheck.checked.length >= check.checked.length) {
              analysis = retry.result;
              check = retryCheck;
            }
          }
        }
        const { summary, score } = analysis;
        const issues = check.checked;
        const note =
          issues.length < MIN_ISSUES
            ? `We could only verify ${issues.length} ${issues.length === 1 ? "issue" : "issues"} against the words on your page, so that's all we're showing. We never show findings we can't point to.`
            : undefined;
        const dropped = analysis.issues.length - issues.length;
        await send({
          event: "step",
          data: { name: "check", status: "done", detail: dropped ? `Verified ${issues.length} of ${analysis.issues.length} issues` : "Checked evidence" },
        });
        await send({ event: "summary", data: summary });
        await send({ event: "score", data: score });
        for (const issue of issues) await send({ event: "issue", data: issue });
        if (note) await send({ event: "note", data: { message: note } });

        const result = { summary, score, issues, ...(note ? { note } : {}) };
        await setStatus(c.env.DB, id, stream.aborted ? "error" : "done", { score: score.score, resultJson: JSON.stringify(result) });
        if (!stream.aborted) await send({ event: "done", data: {} });
      },
      async (_err, stream) => {
        await setStatus(c.env.DB, id, "error");
        await stream.writeSSE({ event: "error", data: JSON.stringify({ message: "Something went wrong." }) });
      },
    );
  });

  return app;
}
