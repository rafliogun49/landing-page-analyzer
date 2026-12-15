import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { renderedPageSchema } from "@lpa/shared";
import { createApp } from "../src/app";
import type { Deps } from "../src/deps";
import healthy from "./fixtures/healthy-notion.json";
import { analysisContent, completion, isVisualRequest, REAL_QUOTES, visualReadContent } from "./helpers";

type Reply = { ok: boolean; status: number; body: unknown } | "hang";

/** Scripted transport: each request takes the next reply; "hang" waits until the router's timeout aborts it. */
function useOpenRouter(replies: Reply[], timeoutMs?: number, chainBudgetMs?: number) {
  const queue = [...replies];
  const requests: any[] = [];
  const deps: Deps = {
    renderer: { render: async () => ({ kind: "rendered", page: renderedPageSchema.parse(healthy) }) },
    openrouter: async (body, signal) => {
      if (isVisualRequest(body)) return completion(visualReadContent());
      requests.push(body);
      const next = queue.shift() ?? { ok: false, status: 500, body: null };
      if (next === "hang") {
        return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
      }
      return next;
    },
    sleep: async () => {},
    modelTimeoutMs: timeoutMs,
    chainBudgetMs,
  };
  return { app: createApp(() => deps), requests };
}

async function run(app: ReturnType<typeof createApp>) {
  const res = await app.request(
    "/api/analyze",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "https://example.com/offer" }) },
    env,
  );
  const text = await res.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((b) => ({ event: /event:\s*(\S+)/.exec(b)?.[1] ?? "message", data: JSON.parse(/data:\s*(.*)/s.exec(b)![1]) }));
}

const good = () => completion(analysisContent([3, 3, 3, 3, 3]));
const rows = async () =>
  (await env.DB.prepare("SELECT model, attempt, status, error FROM llm_calls WHERE step = 'analysis' ORDER BY attempt").all<any>()).results;
const MODELS = ["deepseek/deepseek-v4-pro", "qwen/qwen4-max", "z-ai/glm-5.4"];

beforeEach(async () => {
  await env.DB.exec("DELETE FROM analyses");
  await env.DB.exec("DELETE FROM llm_calls WHERE step = 'analysis'");
});

describe("Model Router: analysis chain", () => {
  it("answers from the first model when it succeeds, without calling the others", async () => {
    const { app, requests } = useOpenRouter([good()]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect(requests).toHaveLength(1);
    expect(await rows()).toMatchObject([{ model: MODELS[0], attempt: 1, status: "ok" }]);
  });

  it("falls back on an HTTP error and logs both attempts", async () => {
    const { app, requests } = useOpenRouter([{ ok: false, status: 502, body: { error: { message: "Provider returned error" } } }, good()]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect(requests.map((r) => r.model)).toEqual(MODELS.slice(0, 2));
    expect(requests[0]).not.toHaveProperty("models");
    expect(await rows()).toMatchObject([
      { model: MODELS[0], attempt: 1, status: "error" },
      { model: MODELS[1], attempt: 2, status: "ok" },
    ]);
  });

  it("falls back on a timeout", async () => {
    const { app } = useOpenRouter(["hang", good()], 20);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect(await rows()).toMatchObject([
      { model: MODELS[0], attempt: 1, status: "timeout" },
      { model: MODELS[1], attempt: 2, status: "ok" },
    ]);
  });

  it("falls back on unparseable JSON", async () => {
    const { app } = useOpenRouter([completion("Sorry, here is prose"), good()]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect(await rows()).toMatchObject([
      { attempt: 1, status: "invalid", error: "Output is not valid JSON" },
      { attempt: 2, status: "ok" },
    ]);
  });

  it("falls back on schema-invalid output", async () => {
    const { app } = useOpenRouter([completion({ verdict: "analysis", summary: {} }), good()]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    const r = await rows();
    expect(r[0].status).toBe("invalid");
    expect(r[1]).toMatchObject({ model: MODELS[1], status: "ok" });
  });

  it("reaches the third model after two failures", async () => {
    const { app } = useOpenRouter([{ ok: false, status: 500, body: null }, completion("nope"), good()]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect((await rows()).map((r: any) => [r.model, r.attempt, r.status])).toEqual([
      [MODELS[0], 1, "error"],
      [MODELS[1], 2, "invalid"],
      [MODELS[2], 3, "ok"],
    ]);
  });

  it("sends each model its own way of turning reasoning off", async () => {
    const { app, requests } = useOpenRouter([{ ok: false, status: 500, body: null }, { ok: false, status: 500, body: null }, good()]);
    await run(app);
    expect(requests.map((r) => r.reasoning)).toEqual([{ effort: "none" }, { effort: "none" }, { effort: "low" }]);
  });

  it("ends with an error event and marks the analysis error when every model fails", async () => {
    const { app } = useOpenRouter([
      { ok: false, status: 429, body: { error: { message: "rate limited" } } },
      "hang",
      completion({ verdict: "analysis" }),
    ], 20);
    const events = await run(app);
    const last = events.at(-1)!;
    expect(last.event).toBe("error");
    expect(last.data.message).toBeTruthy();
    expect((await rows()).map((r: any) => r.status)).toEqual(["error", "timeout", "invalid"]);
    const a = await env.DB.prepare("SELECT status FROM analyses").first<any>();
    expect(a.status).toBe("error");
  });
});

describe("Model Router: stability and leniency", () => {
  it("asks for temperature 0 so the same page rates the same way", async () => {
    const { app, requests } = useOpenRouter([good()]);
    await run(app);
    expect(requests[0].temperature).toBe(0);
  });

  it("unwraps a top-level array holding the one answer", async () => {
    const { app } = useOpenRouter([completion([analysisContent([3, 3, 3, 3, 3])])]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect((await rows()).map((r: any) => r.status)).toEqual(["ok"]);
  });

  it("treats a missing Issue visual flag as false", async () => {
    const content = analysisContent([3, 3, 3, 3, 3]);
    for (const i of content.issues as any[]) delete i.visual;
    const { app } = useOpenRouter([completion(content)]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect(events.filter((e) => e.event === "issue").map((e) => e.data.visual)).toEqual([false, false, false]);
  });

  it("keeps the 5 most severe Issues when the model returns more", async () => {
    const severities = ["low", "low", "medium", "high", "low", "high", "medium"];
    const quotes = severities.map((_, i) => REAL_QUOTES[i % 5]);
    const { app } = useOpenRouter([completion(analysisContent([3, 3, 3, 3, 3], severities, quotes))]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    expect(events.filter((e) => e.event === "issue").map((e) => e.data.severity)).toEqual(["high", "high", "medium", "medium", "low"]);
  });

  it("tells the owner plainly that the AI models could not finish when every model fails", async () => {
    const { app } = useOpenRouter([{ ok: false, status: 500, body: null }, { ok: false, status: 500, body: null }, { ok: false, status: 500, body: null }]);
    const events = await run(app);
    const last = events.at(-1)!;
    expect(last.event).toBe("error");
    expect(last.data.message).toMatch(/AI models/);
    expect(last.data.message).toMatch(/try again shortly/i);
  });

  it("stops the chain when the total time budget is spent and logs the skipped attempt", async () => {
    const { app, requests } = useOpenRouter(["hang", "hang", good()], 100, 150);
    const started = Date.now();
    const events = await run(app);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(events.at(-1)!.event).toBe("error");
    expect(requests).toHaveLength(2);
    const r = await rows();
    expect(r.map((x: any) => x.status)).toEqual(["timeout", "timeout", "error"]);
    expect(r[2]).toMatchObject({ model: MODELS[2], attempt: 3 });
    expect(r[2].error).toMatch(/time budget/i);
  });
});
