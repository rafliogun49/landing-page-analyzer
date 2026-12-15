import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { renderedPageSchema } from "@lpa/shared";
import { createApp } from "../src/app";
import type { Deps } from "../src/deps";
import healthy from "./fixtures/healthy-notion.json";
import { analysisContent, completion, type Ratings, isVisualRequest, visualReadContent } from "./helpers";

function parseSSE(text: string) {
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      return { event, data: JSON.parse(data.join("\n")) };
    });
}

type Reply = { ok: boolean; status: number; body: unknown };
function useOpenRouter(...replies: Reply[]) {
  const queue = [...replies];
  const requests: any[] = [];
  const deps: Deps = {
    renderer: { render: async () => ({ kind: "rendered", page: renderedPageSchema.parse(healthy) }) },
    openrouter: async (body) => {
      if (isVisualRequest(body)) return completion(visualReadContent());
      requests.push(body);
      return queue.shift() ?? { ok: false, status: 500, body: null };
    },
    sleep: async () => {},
  };
  return { app: createApp(() => deps), requests };
}

async function run(app: ReturnType<typeof createApp>) {
  const res = await app.request(
    "/api/analyze",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "https://example.com/offer" }) },
    env,
  );
  return parseSSE(await res.text());
}

beforeEach(async () => {
  await env.DB.exec("DELETE FROM analyses");
  await env.DB.exec("DELETE FROM llm_calls WHERE step = 'analysis'");
});

describe("Analysis", () => {
  it("streams summary, score and issues sorted by severity, and stores the result", async () => {
    const { app } = useOpenRouter(completion(analysisContent([3, 3, 4, 2, 3])));
    const events = await run(app);

    const summary = events.find((e) => e.event === "summary")!;
    expect(summary.data).toEqual({ offer: "Workspace software", audience: "Teams", primaryAction: "Start a free trial" });

    const score = events.find((e) => e.event === "score")!;
    expect(score.data.score).toBe(51);
    expect(score.data.band).toBe("Needs work");
    expect(score.data.criteria.map((c: any) => [c.name, c.weight, c.rating])).toEqual([
      ["Offer clarity", 25, 3],
      ["Primary Action", 25, 3],
      ["Trust & proof", 20, 4],
      ["Visual hierarchy", 15, 2],
      ["Friction & objections", 15, 3],
    ]);
    expect(score.data.criteria[0].reason).toBe("reason offer_clarity");

    const issues = events.filter((e) => e.event === "issue").map((e) => e.data);
    expect(issues.map((i) => i.severity)).toEqual(["high", "medium", "low"]);
    expect(events.at(-1)!.event).toBe("done");

    const row = await env.DB.prepare("SELECT status, score, result_json FROM analyses").first<any>();
    expect(row.status).toBe("done");
    expect(row.score).toBe(51);
    const result = JSON.parse(row.result_json);
    expect(result.summary.primaryAction).toBe("Start a free trial");
    expect(result.issues).toHaveLength(3);
  });

  it.each([
    { ratings: [1, 1, 1, 1, 1], score: 0, band: "Losing visitors" },
    { ratings: [3, 3, 3, 3, 2], score: 46, band: "Losing visitors" },
    { ratings: [3, 3, 3, 3, 3], score: 50, band: "Needs work" },
    { ratings: [4, 4, 4, 4, 4], score: 75, band: "Solid" },
    { ratings: [5, 5, 5, 5, 5], score: 100, band: "Strong" },
  ] as { ratings: Ratings; score: number; band: string }[])("scores ratings $ratings as $score ($band)", async ({ ratings, score, band }) => {
    const { app } = useOpenRouter(completion(analysisContent(ratings)));
    const events = await run(app);
    const e = events.find((x) => x.event === "score")!;
    expect([e.data.score, e.data.band]).toEqual([score, band]);
  });

  it("turns an insufficient_content verdict into an Unreadable result with the model's reason", async () => {
    const { app } = useOpenRouter(completion({ verdict: "insufficient_content", reason: "The page is only a login form." }));
    const events = await run(app);
    const u = events.find((e) => e.event === "unreadable")!;
    expect(u.data).toEqual({ reason: "insufficient_content", message: "The page is only a login form." });
    expect(events.some((e) => e.event === "score")).toBe(false);
    const row = await env.DB.prepare("SELECT status, unreadable_reason, score FROM analyses").first<any>();
    expect(row).toEqual({ status: "unreadable", unreadable_reason: "insufficient_content", score: null });
  });

  it("sends DeepSeek V4 Pro with reasoning off and the outline in the prompt", async () => {
    const { app, requests } = useOpenRouter(completion(analysisContent([3, 3, 3, 3, 3])));
    await run(app);
    expect(requests).toHaveLength(1);
    expect(requests[0].model).toBe("deepseek/deepseek-v4-pro");
    expect(requests[0].reasoning).toEqual({ effort: "none" });
    const text = JSON.stringify(requests[0].messages);
    expect(text).toContain("Primary Action");
    expect(text).toContain("Notion");
  });

  it("logs each call in llm_calls with tokens, cost and latency from the usage field", async () => {
    const { app } = useOpenRouter(completion(analysisContent([3, 3, 3, 3, 3])));
    await run(app);
    const analysis = await env.DB.prepare("SELECT id FROM analyses").first<any>();
    const { results } = await env.DB.prepare("SELECT * FROM llm_calls WHERE step = 'analysis'").all<any>();
    expect(results).toHaveLength(1);
    const row = results[0];
    expect(row).toMatchObject({
      analysis_id: analysis.id,
      step: "analysis",
      model: "deepseek/deepseek-v4-pro",
      attempt: 1,
      status: "ok",
      prompt_tokens: 1200,
      completion_tokens: 300,
      total_tokens: 1500,
      cost_usd: 0.0042,
      error: null,
    });
    expect(row.latency_ms).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(row.input)[1].content).toContain("Notion");
    expect(JSON.parse(row.output).verdict).toBe("analysis");
  });

  it("logs an invalid attempt and ends the analysis with an error when the output fails the schema", async () => {
    const { app } = useOpenRouter(completion({ verdict: "analysis", summary: {} }));
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("error");
    const row = await env.DB.prepare("SELECT status, error, output, prompt_tokens FROM llm_calls WHERE step = 'analysis'").first<any>();
    expect(row.status).toBe("invalid");
    expect(row.error).toBeTruthy();
    expect(row.prompt_tokens).toBe(1200);
    const a = await env.DB.prepare("SELECT status FROM analyses").first<any>();
    expect(a.status).toBe("error");
  });

  it("logs an error attempt when OpenRouter fails", async () => {
    const { app } = useOpenRouter({ ok: false, status: 502, body: { error: { code: 502, message: "Provider returned error" } } });
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("error");
    const row = await env.DB.prepare("SELECT status, error, prompt_tokens FROM llm_calls WHERE step = 'analysis'").first<any>();
    expect(row.status).toBe("error");
    expect(row.error).toContain("Provider returned error");
    expect(row.prompt_tokens).toBeNull();
  });
});
