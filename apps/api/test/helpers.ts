export type Ratings = [number, number, number, number, number];
const KEYS = ["offer_clarity", "primary_action", "trust_proof", "visual_hierarchy", "friction_objections"] as const;

const issue = (severity: string, n: number) => ({
  severity,
  section: "Hero",
  evidence: `quote ${n}`,
  visual: n === 1,
  title: `Issue ${n}`,
  why: `why ${n}`,
  fix: `fix ${n}`,
});

export function analysisContent(ratings: Ratings, severities = ["medium", "high", "low"]) {
  return {
    verdict: "analysis",
    summary: { offer: "Workspace software", audience: "Teams", primaryAction: "Start a free trial" },
    criteria: Object.fromEntries(KEYS.map((k, i) => [k, { rating: ratings[i], reason: `reason ${k}` }])),
    issues: severities.map((s, i) => issue(s, i + 1)),
  };
}

/** A scripted OpenRouter chat completion, shaped like the real response. */
export const completion = (content: unknown, extra: Record<string, unknown> = {}) => ({
  ok: true,
  status: 200,
  body: {
    choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500, cost: 0.0042 },
    ...extra,
  },
});


/** A valid Visual Read as a vision model would return it. */
export function visualReadContent() {
  return {
    firstScreen: "A calm white hero with a large headline and one blue button.",
    ctaProminence: "The blue Start free trial button is the strongest element on the first screen.",
    visualHierarchy: "Headline, then button, then logos; the eye moves down in a clear order.",
    contrast: "The grey subtitle text is low contrast against the white background.",
    clutter: "Little clutter; plenty of whitespace around the hero.",
    imageryFit: "The product screenshot matches the workspace offer.",
  };
}

/** True when an OpenRouter request body carries images, i.e. it is a Visual Read call. */
export const isVisualRequest = (body: any) => JSON.stringify(body?.messages ?? []).includes('"image_url"');
