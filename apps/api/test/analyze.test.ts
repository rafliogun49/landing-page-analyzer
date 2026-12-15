import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { renderedPageSchema, type RenderedPage } from "@lpa/shared";
import { createApp } from "../src/app";
import type { Deps, RenderResult } from "../src/deps";
import { analysisContent, completion, isVisualRequest, visualReadContent } from "./helpers";
import comingSoon from "./fixtures/coming-soon.json";
import botBlock from "./fixtures/bot-block-zillow.json";
import healthy from "./fixtures/healthy-notion.json";
import jsHeavy from "./fixtures/js-heavy-framer.json";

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

const EXPECTED_HEALTHY_DETAIL = "7 sections, 656 words, 110 buttons";
const page = (fixture: unknown): RenderedPage => renderedPageSchema.parse(fixture);

/** Fake Page Renderer: plays back the queued results, one per render call. */
function fakeRenderer(...results: RenderResult[]) {
  const queue = [...results];
  const last = results.at(-1);
  const calls: string[] = [];
  const deps: Deps = {
    renderer: {
      render: async (url) => {
        calls.push(url);
        return queue.shift() ?? last ?? { kind: "unreadable", reason: "load_failed" };
      },
    },
    openrouter: async (body) => completion(isVisualRequest(body) ? visualReadContent() : analysisContent([3, 3, 3, 3, 3])),
    sleep: async () => {},
  };
  return { deps, calls };
}

let app = createApp(() => fakeRenderer({ kind: "rendered", page: page(healthy) }).deps);

function useRenderer(...results: RenderResult[]) {
  const fake = fakeRenderer(...results);
  app = createApp(() => fake.deps);
  return fake;
}

function analyze(body: unknown) {
  return app.request(
    "/api/analyze",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    env,
  );
}

beforeEach(async () => {
  useRenderer({ kind: "rendered", page: page(healthy) });
  await env.DB.exec("DELETE FROM analyses");
});

describe("POST /api/analyze", () => {
  it("streams step events then done, and records a finished analysis row", async () => {
    const res = await analyze({ url: "https://example.com/offer" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const events = parseSSE(await res.text());
    const names = events.map((e) => e.event);
    expect(names.at(-1)).toBe("done");
    expect(names.slice(0, -1).every((n) => ["step", "screenshot", "summary", "score", "issue"].includes(n))).toBe(true);
    expect(names.length).toBeGreaterThan(2);
    expect(events[0].data).toMatchObject({ status: "active" });

    const rows = (await env.DB.prepare("SELECT * FROM analyses").all()).results;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ url: "https://example.com/offer", status: "done" });
  });

  it("normalises a URL without a scheme to https://", async () => {
    const res = await analyze({ url: "example.com/offer" });
    await res.text();
    const row = await env.DB.prepare("SELECT url FROM analyses").first<{ url: string }>();
    expect(row?.url).toBe("https://example.com/offer");
  });

  it.each(["", "not a url", "http://", "ftp://example.com", "localhost"])(
    "rejects obviously invalid URL %j before streaming or writing a row",
    async (url) => {
      const res = await analyze({ url });
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/json");
      const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM analyses").first<{ n: number }>();
      expect(count?.n).toBe(0);
    },
  );
});

describe("rendering the page", () => {
  it("reports the render time on the Loading step and delivers the screenshot with page dimensions", async () => {
    const events = parseSSE(await (await analyze({ url: "https://example.com/offer" })).text());

    const loadDone = events.find((e) => e.event === "step" && e.data.name === "load" && e.data.status === "done");
    expect(loadDone?.data.detail).toMatch(/^Loaded in \d+(\.\d)? s$/);

    const shot = events.find((e) => e.event === "screenshot");
    expect(shot?.data.first).toBe(healthy.screenshots.first);
    expect(shot?.data.tiles).toEqual(healthy.screenshots.tiles);
    expect(shot?.data.page).toEqual(healthy.page);

    expect(events.findIndex((e) => e.event === "screenshot")).toBeGreaterThan(events.indexOf(loadDone!));
    expect(events.at(-1)?.event).toBe("done");
  });

  it("also handles a JS-heavy page", async () => {
    useRenderer({ kind: "rendered", page: page(jsHeavy) });
    const events = parseSSE(await (await analyze({ url: "https://example.com/" })).text());
    expect(events.find((e) => e.event === "screenshot")?.data.page).toEqual(jsHeavy.page);
    expect(events.at(-1)?.event).toBe("done");
  });
});

describe("Unreadable outcomes", () => {
  const cases = [
    { reason: "load_failed", result: { kind: "unreadable", reason: "load_failed" }, words: /couldn't open/ },
    { reason: "not_html", result: { kind: "unreadable", reason: "not_html" }, words: /PDF or an image/ },
    { reason: "timeout", result: { kind: "unreadable", reason: "timeout" }, words: /30 seconds/ },
    { reason: "blocked", result: { kind: "unreadable", reason: "blocked" }, words: /bot protection/ },
    {
      reason: "blocked",
      name: "a challenge page that loaded fine (bot-block fixture)",
      result: { kind: "rendered", page: botBlock },
      words: /bot protection/,
    },
  ] as const;

  it.each(cases)("$reason $name ends with an unreadable event and an unreadable row", async ({ reason, result, words }) => {
    useRenderer(
      result.kind === "rendered" ? { kind: "rendered", page: page(result.page) } : (result as RenderResult),
    );
    const events = parseSSE(await (await analyze({ url: "https://example.com/offer" })).text());

    const last = events.at(-1)!;
    expect(last.event).toBe("unreadable");
    expect(last.data.reason).toBe(reason);
    expect(last.data.message).toMatch(words);
    expect(events.some((e) => e.event === "done")).toBe(false);

    const row = await env.DB.prepare("SELECT status, unreadable_reason, score FROM analyses").first();
    expect(row).toEqual({ status: "unreadable", unreadable_reason: reason, score: null });
  });
});

describe("Reading content", () => {
  it("refuses a coming-soon page as unreadable for too little content, with the word count", async () => {
    useRenderer({ kind: "rendered", page: page(comingSoon) });
    const events = parseSSE(await (await analyze({ url: "https://example.com/" })).text());

    const last = events.at(-1)!;
    expect(last.event).toBe("unreadable");
    expect(last.data.reason).toBe("too_little_content");
    expect(last.data.message).toMatch(/only 10 words/i);
    expect(events.some((e) => e.event === "done")).toBe(false);
    const row = await env.DB.prepare("SELECT status, unreadable_reason, score FROM analyses").first();
    expect(row).toEqual({ status: "unreadable", unreadable_reason: "too_little_content", score: null });
  });

  it("reports section, word and button counts on the Reading content step of a healthy page", async () => {
    const events = parseSSE(await (await analyze({ url: "https://example.com/" })).text());
    const read = events.filter((e) => e.event === "step" && e.data.name === "read");
    expect(read.map((e) => e.data.status)).toEqual(["active", "done"]);
    expect(read[1].data.detail).toMatch(/^\d+ sections?, [\d,]+ words, \d+ buttons?$/);
    expect(read[1].data.detail).toBe(EXPECTED_HEALTHY_DETAIL);
  });
});

describe("Browser Rendering 429 (Workers Free limits)", () => {
  it("shows a busy, retrying step, retries once, and then carries on normally", async () => {
    const fake = useRenderer({ kind: "rate_limited", retryAfterMs: 1500 }, { kind: "rendered", page: page(healthy) });
    const events = parseSSE(await (await analyze({ url: "https://example.com/offer" })).text());

    expect(fake.calls).toHaveLength(2);
    const busy = events.find((e) => e.event === "step" && /busy/i.test(e.data.detail ?? ""));
    expect(busy?.data).toMatchObject({ name: "load", status: "active" });
    expect(events.find((e) => e.event === "screenshot")).toBeDefined();
    expect(events.at(-1)?.event).toBe("done");
  });

  it("gives a clear busy message when the retry is also rate limited, and does not retry again", async () => {
    const fake = useRenderer({ kind: "rate_limited" });
    const events = parseSSE(await (await analyze({ url: "https://example.com/offer" })).text());

    expect(fake.calls).toHaveLength(2);
    const last = events.at(-1)!;
    expect(last.event).toBe("error");
    expect(last.data.message).toMatch(/busy.*try again/i);
    const row = await env.DB.prepare("SELECT status FROM analyses").first();
    expect(row).toEqual({ status: "error" });
  });
});
