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

export const unreadableReasonSchema = z.enum(["load_failed", "not_html", "timeout", "blocked", "too_little_content", "insufficient_content"]);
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
  insufficient_content: {
    label: "Not enough to judge",
    message: "The page doesn't give enough information to judge honestly, so we're not giving it a score.",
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

/** What the vision model must return: a short written account of how the page looks. */
export const visualReadSchema = z.object({
  firstScreen: z.string().min(1),
  ctaProminence: z.string().min(1),
  visualHierarchy: z.string().min(1),
  contrast: z.string().min(1),
  clutter: z.string().min(1),
  imageryFit: z.string().min(1),
});
export type VisualRead = z.infer<typeof visualReadSchema>;

export const CRITERIA = [
  { key: "offer_clarity", name: "Offer clarity", weight: 25 },
  { key: "primary_action", name: "Primary Action", weight: 25 },
  { key: "trust_proof", name: "Trust & proof", weight: 20 },
  { key: "visual_hierarchy", name: "Visual hierarchy", weight: 15 },
  { key: "friction_objections", name: "Friction & objections", weight: 15 },
] as const;
export type CriterionKey = (typeof CRITERIA)[number]["key"];

export const severitySchema = z.enum(["high", "medium", "low"]);
export type Severity = z.infer<typeof severitySchema>;

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const;

export const pageSummarySchema = z.object({
  offer: z.string().min(1),
  audience: z.string().min(1),
  primaryAction: z.string().min(1),
});
export type PageSummary = z.infer<typeof pageSummarySchema>;

export const ratingSchema = z.number().int().min(1).max(5);
export const criterionRatingSchema = z.object({ rating: ratingSchema, reason: z.string().min(1) });

export const issueSchema = z.object({
  severity: severitySchema,
  /** The Section the Evidence was found in, such as Hero or Pricing. */
  section: z.string().min(1),
  /** Quote copied word for word from the page. */
  evidence: z.string().min(1),
  /** Models sometimes leave this out; a missing flag means the Issue is about the words. */
  visual: z.boolean().default(false),
  title: z.string().min(1),
  why: z.string().min(1),
  fix: z.string().min(1),
});
export type Issue = z.infer<typeof issueSchema>;

/** An Issue whose Evidence was found on the page; `pin` is the top-left of the matched block as 0..1 of the page size; absent when the quote is only in a button, heading or image alt text. */
export const pinnedIssueSchema = issueSchema.extend({ pin: z.object({ x: z.number(), y: z.number() }).optional() });
export type PinnedIssue = z.infer<typeof pinnedIssueSchema>;

/** What the model must return: an insufficient_content verdict, or a full Analysis. */
export const modelAnalysisSchema = z.discriminatedUnion("verdict", [
  z.object({ verdict: z.literal("insufficient_content"), reason: z.string().min(1) }),
  z.object({
    verdict: z.literal("analysis"),
    summary: pageSummarySchema,
    criteria: z.object({
      offer_clarity: criterionRatingSchema,
      primary_action: criterionRatingSchema,
      trust_proof: criterionRatingSchema,
      visual_hierarchy: criterionRatingSchema,
      friction_objections: criterionRatingSchema,
    }),
    // More than 5 Issues is not a failure: keep the 5 most severe.
    issues: z
      .array(issueSchema)
      .min(3)
      .transform((all) => [...all].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]).slice(0, 5)),
  }),
]);
export type ModelAnalysis = z.infer<typeof modelAnalysisSchema>;

export const scoreBandSchema = z.enum(["Losing visitors", "Needs work", "Solid", "Strong"]);
export type ScoreBand = z.infer<typeof scoreBandSchema>;

export const scoreEventSchema = z.object({
  score: z.number().int().min(0).max(100),
  band: scoreBandSchema,
  criteria: z.array(
    z.object({ key: z.string(), name: z.string(), weight: z.number(), rating: ratingSchema, reason: z.string() }),
  ),
});
export type ScoreEvent = z.infer<typeof scoreEventSchema>;

/** Stored in `analyses.result_json` and rebuilt from the summary, score and issue events. */
export const analysisResultSchema = z.object({
  summary: pageSummarySchema,
  score: scoreEventSchema,
  issues: z.array(pinnedIssueSchema),
  /** Short note shown when fewer than 3 Issues could be verified against the page. */
  note: z.string().optional(),
});
export type AnalysisResult = z.infer<typeof analysisResultSchema>;

export const analysisEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("step"), data: stepEventSchema }),
  z.object({ event: z.literal("summary"), data: pageSummarySchema }),
  z.object({ event: z.literal("score"), data: scoreEventSchema }),
  z.object({ event: z.literal("issue"), data: pinnedIssueSchema }),
  z.object({ event: z.literal("note"), data: z.object({ message: z.string() }) }),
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

/** What a weak page is costing the owner, worded from the Primary Action ("Book ..." -> "bookings"). */
export function costOutcome(primaryAction: string): string {
  const a = primaryAction.toLowerCase();
  if (/\b(book|schedule|reserve|appointment)/.test(a)) return "bookings";
  if (/\b(buy|purchase|order|shop|checkout|add to cart)/.test(a)) return "sales";
  if (/\b(sign ?up|sign-up|register|subscribe|join|trial)/.test(a)) return "sign-ups";
  if (/\b(download|get the)/.test(a)) return "downloads";
  if (/\b(call|contact|enquir|inquir|quote|demo|message|whatsapp|request)/.test(a)) return "enquiries";
  return "visitors";
}
