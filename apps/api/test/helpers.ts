export type Ratings = [number, number, number, number, number];
const KEYS = ["offer_clarity", "primary_action", "trust_proof", "visual_hierarchy", "friction_objections"] as const;

/** Real text on the healthy-notion fixture, so Evidence checks pass by default. */
export const REAL_QUOTES = [
  "A shared brain for your team and agents.",
  "Notion turns your team\u2019s knowledge into the context your AI is missing.",
  "Notion knows what your agents don\u2019t.",
  "Introducing Notion Notetaker",
  "Syncing 200 conversations\u2026",
];

const issue = (severity: string, n: number, quote?: string) => ({
  severity,
  section: "Hero",
  evidence: quote ?? REAL_QUOTES[n - 1],
  visual: n === 1,
  title: `Issue ${n}`,
  why: `why ${n}`,
  fix: `fix ${n}`,
});

export function analysisContent(ratings: Ratings, severities = ["medium", "high", "low"], quotes: string[] = []) {
  return {
    verdict: "analysis",
    summary: { offer: "Workspace software", audience: "Teams", primaryAction: "Start a free trial" },
    criteria: Object.fromEntries(KEYS.map((k, i) => [k, { rating: ratings[i], reason: `reason ${k}` }])),
    issues: severities.map((s, i) => issue(s, i + 1, quotes[i])),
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

