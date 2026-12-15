import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { renderedPageSchema } from "@lpa/shared";
import { createApp } from "../src/app";
import type { Deps } from "../src/deps";
import healthy from "./fixtures/healthy-notion.json";
import { analysisContent, completion, REAL_QUOTES, isVisualRequest, visualReadContent } from "./helpers";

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

const withQuotes = (quotes: string[], severities = ["high", "medium", "low"]) =>
  completion(analysisContent([3, 3, 3, 3, 3], severities, quotes));
const issuesOf = (events: ReturnType<typeof parseSSE>) => events.filter((e) => e.event === "issue").map((e) => e.data);

beforeEach(async () => {
  await env.DB.exec("DELETE FROM analyses");
  await env.DB.exec("DELETE FROM llm_calls WHERE step = 'analysis'");
});

describe("Evidence check", () => {
  it("matches quotes ignoring whitespace, curly versus straight quotes and letter case", async () => {
    const { app } = useOpenRouter(
      withQuotes([
        "a  SHARED brain\nfor your team and agents.",
        "Notion turns your team's knowledge into the context your AI is missing.",
        "NOTION KNOWS WHAT YOUR AGENTS DON'T.",
      ]),
    );
    const issues = issuesOf(await run(app));
    expect(issues).toHaveLength(3);
  });

  it("gives each issue pin coordinates from the matched block's bounding box, relative to the page size", async () => {
    // Fixture page is 1440 x 4820; the h1 block sits at x 118, y 188.
    const { app } = useOpenRouter(withQuotes(REAL_QUOTES.slice(0, 3)));
    const issues = issuesOf(await run(app));
    const hero = issues.find((i) => i.evidence === REAL_QUOTES[0])!;
    expect(hero.pin.x).toBeCloseTo(118 / 1440, 4);
    expect(hero.pin.y).toBeCloseTo(188 / 4820, 4);
  });

  it("shows the Checking evidence step between Analyzing and the first issue", async () => {
    const { app } = useOpenRouter(withQuotes(REAL_QUOTES.slice(0, 3)));
    const events = await run(app);
    const at = (pred: (e: (typeof events)[number]) => boolean) => events.findIndex(pred);
    const checkActive = at((e) => e.event === "step" && e.data.name === "check" && e.data.status === "active");
    const checkDone = at((e) => e.event === "step" && e.data.name === "check" && e.data.status === "done");
    const firstIssue = at((e) => e.event === "issue");
    expect(checkActive).toBeGreaterThan(-1);
    expect(checkDone).toBeGreaterThan(checkActive);
    expect(firstIssue).toBeGreaterThan(checkDone);
  });

  it("drops Issues whose quote is not on the page, and never lets them reach the owner", async () => {
    const four = ["high", "medium", "low", "low"];
    const { app, requests } = useOpenRouter(withQuotes([...REAL_QUOTES.slice(0, 3), "Free forever, no credit card needed"], four));
    const events = await run(app);
    const issues = issuesOf(events);
    expect(issues.map((i) => i.evidence)).toEqual(REAL_QUOTES.slice(0, 3));
    expect(requests).toHaveLength(1);
    expect(events.some((e) => e.event === "note")).toBe(false);
    const row = await env.DB.prepare("SELECT result_json FROM analyses").first<any>();
    expect(JSON.parse(row.result_json).issues).toHaveLength(3);
  });

  it("retries the Analysis once with the failed quotes listed when fewer than 3 Issues survive", async () => {
    const { app, requests } = useOpenRouter(
      withQuotes([REAL_QUOTES[0], "Made up one", "Made up two"]),
      withQuotes(REAL_QUOTES.slice(0, 3)),
    );
    const events = await run(app);
    expect(requests).toHaveLength(2);
    const feedback = JSON.stringify(requests[1].messages);
    expect(feedback).toContain("Made up one");
    expect(feedback).toContain("Made up two");
    expect(issuesOf(events)).toHaveLength(3);
    expect(events.some((e) => e.event === "note")).toBe(false);
    const { results } = await env.DB.prepare("SELECT step FROM llm_calls WHERE step = 'analysis'").all<any>();
    expect(results).toHaveLength(2);
  });

  it("shows the checked Issues with a short note when the retry still has fewer than 3, and never fills the gap", async () => {
    const { app, requests } = useOpenRouter(
      withQuotes([REAL_QUOTES[0], "Made up one", "Made up two"]),
      withQuotes([REAL_QUOTES[0], REAL_QUOTES[1], "Still made up"]),
      withQuotes(REAL_QUOTES.slice(0, 3)), // a third call must never be made
    );
    const events = await run(app);
    expect(requests).toHaveLength(2);
    expect(issuesOf(events).map((i) => i.evidence)).toEqual([REAL_QUOTES[0], REAL_QUOTES[1]]);
    const note = events.find((e) => e.event === "note")!;
    expect(note.data.message).toContain("2 issues");
    expect(events.at(-1)!.event).toBe("done");
    const row = await env.DB.prepare("SELECT status, result_json FROM analyses").first<any>();
    expect(row.status).toBe("done");
    expect(JSON.parse(row.result_json).note).toBe(note.data.message);
  });

  it("keeps the first attempt's checked Issues when the retry fails", async () => {
    const { app } = useOpenRouter(withQuotes([REAL_QUOTES[0], "Made up one", "Made up two"]), { ok: false, status: 502, body: null });
    const events = await run(app);
    expect(issuesOf(events)).toHaveLength(1);
    expect(events.some((e) => e.event === "note")).toBe(true);
    expect(events.at(-1)!.event).toBe("done");
  });
});
