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

export const unreadableReasonSchema = z.enum(["load_failed", "not_html", "timeout", "blocked", "too_little_content"]);
export type UnreadableReason = z.infer<typeof unreadableReasonSchema>;

/** Plain-language message shown to the owner for each Unreadable reason. */
export const UNREADABLE_MESSAGES: Record<UnreadableReason, { label: string; message: string }> = {
  load_failed: {
    label: "Page didn't load",
    message: "We couldn't open this page. The link may be broken, or the site returned an error. Check the address and try again.",
  },
  not_html: {
    label: "Not a web page",
    message: "This link points to a file, such as a PDF or an image, not a web page. Paste the address of the landing page itself.",
  },
  timeout: {
    label: "Took too long",
    message: "The page took longer than 30 seconds to load, so we stopped. It may be too slow or heavy to analyze.",
  },
  too_little_content: {
    label: "Too little content",
    message: "The page has too little text to judge honestly, so we're not giving it a score.",
  },
  blocked: {
    label: "Page blocked our visit",
    message: "The page stopped our visit with bot protection, a login wall or an access check, so we couldn't see what a visitor sees.",
  },
};

export const screenshotEventSchema = z.object({
  /** Base64 JPEG of the first screen at full sharpness. */
  first: z.string(),
  /** Base64 JPEGs of scaled-down scroll tiles, top to bottom. */
  tiles: z.array(z.string()),
  page: z.object({ width: z.number(), height: z.number() }),
});
export type ScreenshotEvent = z.infer<typeof screenshotEventSchema>;

export const analysisEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("step"), data: stepEventSchema }),
  z.object({ event: z.literal("screenshot"), data: screenshotEventSchema }),
  z.object({
    event: z.literal("unreadable"),
    data: z.object({ reason: unreadableReasonSchema, message: z.string() }),
  }),
  z.object({ event: z.literal("done"), data: z.object({}) }),
  z.object({ event: z.literal("error"), data: z.object({ message: z.string() }) }),
]);
export type AnalysisEvent = z.infer<typeof analysisEventSchema>;

const boxSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });

/** What the Page Renderer sees: the page as a visitor would after it finished loading and scrolling. */
export const renderedPageSchema = z.object({
  url: z.string(),
  title: z.string(),
  metaDescription: z.string(),
  page: z.object({ width: z.number(), height: z.number() }),
  textBlocks: z.array(z.object({ text: z.string(), tag: z.string(), box: boxSchema })),
  headings: z.array(z.object({ level: z.number(), text: z.string() })),
  buttons: z.array(z.object({ text: z.string() })),
  links: z.array(z.object({ text: z.string(), href: z.string() })),
  formFields: z.array(z.object({ label: z.string() })),
  images: z.array(z.object({ alt: z.string() })),
  screenshots: z.object({ first: z.string(), tiles: z.array(z.string()) }),
});
export type RenderedPage = z.infer<typeof renderedPageSchema>;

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
