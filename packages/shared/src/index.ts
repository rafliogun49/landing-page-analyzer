import { z } from "zod";

/**
 * Turns whatever the owner pasted into a Landing Page URL, or null when it is
 * obviously invalid. A missing scheme becomes `https://`.
 */
export function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".")) return null;
  return url.href;
}

export const analyzeRequestSchema = z.object({ url: z.string() });

export const stepNameSchema = z.enum(["load", "read", "look", "analyze", "check"]);
export type StepName = z.infer<typeof stepNameSchema>;

export const stepEventSchema = z.object({
  name: stepNameSchema,
  status: z.enum(["active", "done"]),
  detail: z.string().optional(),
});
export type StepEvent = z.infer<typeof stepEventSchema>;

export const analysisEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("step"), data: stepEventSchema }),
  z.object({ event: z.literal("done"), data: z.object({}) }),
  z.object({ event: z.literal("error"), data: z.object({ message: z.string() }) }),
]);
export type AnalysisEvent = z.infer<typeof analysisEventSchema>;

export const analysisStatusSchema = z.enum(["running", "done", "unreadable", "error"]);
export type AnalysisStatus = z.infer<typeof analysisStatusSchema>;

export interface AnalysisRow {
  id: string;
  url: string;
  status: AnalysisStatus;
  unreadable_reason: string | null;
  result_json: string | null;
  score: number | null;
  created_at: string;
}
