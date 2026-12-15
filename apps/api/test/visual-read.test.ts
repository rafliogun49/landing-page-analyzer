import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { renderedPageSchema } from "@lpa/shared";
import { createApp } from "../src/app";
import type { Deps } from "../src/deps";
import healthy from "./fixtures/healthy-notion.json";
import { analysisContent, completion, isVisualRequest, visualReadContent } from "./helpers";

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

/** Scripted transport: separate queues for vision requests and text-only (Analysis) requests. */
function setup(visual: Reply[], analysis: Reply[] = [completion(analysisContent([3, 3, 3, 3, 3]))]) {
  const v = [...visual];
  const a = [...analysis];
  const requests: any[] = [];
  const deps: Deps = {
    renderer: { render: async () => ({ kind: "rendered", page: renderedPageSchema.parse(healthy) }) },
    openrouter: async (body) => {
      requests.push(body);
      const queue = isVisualRequest(body) ? v : a;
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
  await env.DB.exec("DELETE FROM llm_calls");
});

describe("Visual Read", () => {
  it("sends the first screen and the scroll tiles, labelled, to qwen/qwen3.7-plus", async () => {
    const { app, requests } = setup([completion(visualReadContent())]);
    await run(app);
    const req = requests.find(isVisualRequest)!;
    expect(req.model).toBe("qwen/qwen3.7-plus");
    const parts = req.messages.at(-1).content;
    const labels = parts.filter((p: any) => p.type === "text").map((p: any) => p.text);
    expect(labels).toEqual(["first screen", "scroll 1"]);
    const urls = parts.filter((p: any) => p.type === "image_url").map((p: any) => p.image_url.url);
    expect(urls).toHaveLength(2);
    expect(urls.every((u: string) => u.startsWith("data:image/jpeg;base64,/9j/"))).toBe(true);
  });

  it("shows the Looking at the design step as active then done", async () => {
    const { app } = setup([completion(visualReadContent())]);
    const events = await run(app);
    const look = events.filter((e) => e.event === "step" && e.data.name === "look");
    expect(look.map((e) => e.data.status)).toEqual(["active", "done"]);
    expect(look[1].data.detail).toBe("Looked at 2 screenshots");
  });

  it("asks for temperature 0", async () => {
    const { app, requests } = setup([completion(visualReadContent())]);
    await run(app);
    expect(requests.find(isVisualRequest)!.temperature).toBe(0);
  });

  it("puts the Visual Read into the Analysis input", async () => {
    const { app, requests } = setup([completion(visualReadContent())]);
    await run(app);
    const analysisReq = requests.find((r) => !isVisualRequest(r))!;
    const text = JSON.stringify(analysisReq.messages);
    expect(text).toContain("The grey subtitle text is low contrast");
    expect(text).toContain("Visual Read of the screenshots");
  });

  it("logs images as placeholders in llm_calls, never the base64", async () => {
    const { app } = setup([completion(visualReadContent())]);
    await run(app);
    const row = await env.DB.prepare("SELECT step, model, input, output FROM llm_calls WHERE step = 'visual_read'").first<any>();
    expect(row.model).toBe("qwen/qwen3.7-plus");
    expect(row.input).not.toContain("base64");
    const parts = JSON.parse(row.input).at(-1).content;
    const placeholders = parts.filter((p: any) => p.type === "image_url").map((p: any) => p.image_url.url);
    expect(placeholders[0]).toMatch(/^\[image: first-screen 1440×\d+ jpeg, \d+ KB\]$/);
    expect(placeholders[1]).toMatch(/^\[image: scroll-1 \d+×\d+ jpeg, \d+ KB\]$/);
    expect(JSON.parse(row.output).ctaProminence).toContain("Start free trial");
  });

  it("falls back to glm-5.4 then kimi-k2.6, logging an attempt each", async () => {
    const bad = { ok: false, status: 502, body: { error: { message: "down" } } };
    const { app } = setup([bad, bad, completion(visualReadContent())]);
    const events = await run(app);
    const { results } = await env.DB.prepare("SELECT model, attempt, status FROM llm_calls WHERE step = 'visual_read' ORDER BY attempt").all<any>();
    expect(results).toEqual([
      { model: "qwen/qwen3.7-plus", attempt: 1, status: "error" },
      { model: "z-ai/glm-5.4", attempt: 2, status: "error" },
      { model: "moonshotai/kimi-k2.6", attempt: 3, status: "ok" },
    ]);
    expect(events.at(-1)!.event).toBe("done");
  });

  it("treats output missing a field as invalid and moves to the next model", async () => {
    const { visualHierarchy: _, ...partial } = visualReadContent();
    const { app } = setup([completion(partial), completion(visualReadContent())]);
    await run(app);
    const { results } = await env.DB.prepare("SELECT model, status FROM llm_calls WHERE step = 'visual_read' ORDER BY attempt").all<any>();
    expect(results).toEqual([
      { model: "qwen/qwen3.7-plus", status: "invalid" },
      { model: "z-ai/glm-5.4", status: "ok" },
    ]);
  });

  it("still analyzes from text alone when every vision model fails", async () => {
    const bad = { ok: false, status: 500, body: null };
    const { app, requests } = setup([bad, bad, bad]);
    const events = await run(app);
    expect(events.at(-1)!.event).toBe("done");
    const look = events.filter((e) => e.event === "step" && e.data.name === "look");
    expect(look.at(-1)!.data).toMatchObject({ status: "done", detail: "Couldn't look at the design" });
    const analysisReq = requests.find((r) => !isVisualRequest(r))!;
    expect(JSON.stringify(analysisReq.messages)).not.toContain("Visual Read of the screenshots");
  });
});
