import { pinnedIssueSchema, pageSummarySchema, scoreEventSchema, screenshotEventSchema, stepEventSchema, unreadableReasonSchema, type PinnedIssue, type PageSummary, type ScoreEvent, type ScreenshotEvent, type StepEvent, type UnreadableReason } from "@lpa/shared";
import { z } from "zod";

export type StreamMessage =
  | { event: "step"; data: StepEvent }
  | { event: "screenshot"; data: ScreenshotEvent }
  | { event: "summary"; data: PageSummary }
  | { event: "score"; data: ScoreEvent }
  | { event: "issue"; data: PinnedIssue }
  | { event: "note"; data: { message: string } }
  | { event: "unreadable"; data: { reason: UnreadableReason; message: string } }
  | { event: "done"; data: Record<string, never> }
  | { event: "error"; data: { message: string } };

const unreadableSchema = z.object({ reason: unreadableReasonSchema, message: z.string() });

/** POSTs the URL and yields parsed Server-Sent Events (EventSource is GET-only). */
export async function* streamAnalyze(url: string, signal?: AbortSignal): AsyncGenerator<StreamMessage> {
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Request failed (${res.status})`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value.replace(/\r\n/g, "\n");
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of raw.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (!data.length) continue;
      const json = JSON.parse(data.join("\n"));
      if (event === "step") yield { event, data: stepEventSchema.parse(json) };
      else if (event === "screenshot") yield { event, data: screenshotEventSchema.parse(json) };
      else if (event === "summary") yield { event, data: pageSummarySchema.parse(json) };
      else if (event === "score") yield { event, data: scoreEventSchema.parse(json) };
      else if (event === "issue") yield { event, data: pinnedIssueSchema.parse(json) };
      else if (event === "note") yield { event, data: z.object({ message: z.string() }).parse(json) };
      else if (event === "unreadable") yield { event, data: unreadableSchema.parse(json) };
      else if (event === "done" || event === "error") yield { event, data: json };
    }
  }
}
