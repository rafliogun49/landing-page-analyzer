import { analyzeRequestSchema, normalizeUrl, type AnalysisEvent } from "@lpa/shared";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Bindings, Deps, Env } from "./deps";
import { realDeps } from "./real-deps";

const STUB_STEPS = [
  { name: "load", label: "Loaded page" },
  { name: "read", label: "Read content" },
  { name: "look", label: "Looked at the design" },
  { name: "analyze", label: "Analyzed against the Primary Action" },
  { name: "check", label: "Checked evidence" },
] as const;

/** Builds the Hono app. Deps are created per request from the Worker bindings, so tests can inject fakes. */
export function createApp(makeDeps: (env: Bindings) => Deps = realDeps) {
  const app = new Hono<Env>();

  app.post("/api/analyze", async (c) => {
    const parsed = analyzeRequestSchema.safeParse(await c.req.json().catch(() => null));
    const url = parsed.success ? normalizeUrl(parsed.data.url) : null;
    if (!url) return c.json({ error: "Enter a full page address, like https://yourbusiness.com/offer" }, 400);

    // Dependencies are not used by the stubbed pipeline yet; built here so the seam exists.
    makeDeps(c.env);

    const id = crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO analyses (id, url, status) VALUES (?, ?, 'running')").bind(id, url).run();

    return streamSSE(
      c,
      async (stream) => {
        const send = (e: AnalysisEvent) => stream.writeSSE({ event: e.event, data: JSON.stringify(e.data) });
        for (const step of STUB_STEPS) {
          if (stream.aborted) break;
          await send({ event: "step", data: { name: step.name, status: "active" } });
          await send({ event: "step", data: { name: step.name, status: "done", detail: step.label } });
        }
        const status = stream.aborted ? "error" : "done";
        await c.env.DB.prepare("UPDATE analyses SET status = ? WHERE id = ?").bind(status, id).run();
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
