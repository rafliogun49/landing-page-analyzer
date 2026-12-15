import { CRITERIA, type ModelAnalysis, type ScoreBand, type ScoreEvent } from "@lpa/shared";

type Ok = Extract<ModelAnalysis, { verdict: "analysis" }>;

export function scoreBand(score: number): ScoreBand {
  if (score >= 85) return "Strong";
  if (score >= 70) return "Solid";
  if (score >= 50) return "Needs work";
  return "Losing visitors";
}

/** The Score is calculated here, never by the model: round(sum of weight x (rating - 1) / 4). */
export function computeScore(criteria: Ok["criteria"]): ScoreEvent {
  const rows = CRITERIA.map((c) => ({ key: c.key, name: c.name, weight: c.weight, ...criteria[c.key] }));
  const score = Math.round(rows.reduce((sum, r) => sum + (r.weight * (r.rating - 1)) / 4, 0));
  return { score, band: scoreBand(score), criteria: rows };
}
