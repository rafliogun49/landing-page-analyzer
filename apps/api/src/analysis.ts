import { modelAnalysisSchema, type AnalysisResult, type VisualRead } from "@lpa/shared";
import type { OpenRouterTransport } from "./deps";
import { buildAnalysisMessages } from "./analysis-prompt";
import { callModel } from "./router";
import type { PageOutline } from "./outline";
import { computeScore } from "./scorer";

export type AnalysisOutcome =
  | { kind: "analysis"; result: AnalysisResult }
  | { kind: "insufficient_content"; reason: string }
  | { kind: "failed"; error: string };

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

/** The Analysis step: a Model Router call, scored in code. */
export async function runAnalysis(
  transport: OpenRouterTransport,
  db: D1Database,
  analysisId: string,
  outline: PageOutline,
  signal?: AbortSignal,
  timeoutMs?: number,
  visualRead?: VisualRead | null,
): Promise<AnalysisOutcome> {
  const res = await callModel({
    transport,
    db,
    analysisId,
    step: "analysis",
    messages: buildAnalysisMessages(outline, visualRead),
    schema: modelAnalysisSchema,
    signal,
    timeoutMs,
  });
  if (!res.ok) return { kind: "failed", error: res.error };

  const out = res.value;
  if (out.verdict === "insufficient_content") return { kind: "insufficient_content", reason: out.reason };
  return {
    kind: "analysis",
    result: {
      summary: out.summary,
      score: computeScore(out.criteria),
      issues: [...out.issues].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
    },
  };
}
