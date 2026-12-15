import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";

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

// Fakes for the two injectable dependencies (unused by the stub pipeline yet).
const app = createApp(() => ({
  renderer: { render: async () => ({ kind: "unreadable" as const, reason: "load_failed" }) },
  openrouter: async () => ({ ok: false, status: 500, body: null }),
}));

function analyze(body: unknown) {
  return app.request(
    "/api/analyze",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    env,
  );
}

beforeEach(async () => {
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
    expect(names.slice(0, -1).every((n) => n === "step")).toBe(true);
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
