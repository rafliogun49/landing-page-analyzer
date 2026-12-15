import { modelAnalysisSchema, type AnalysisResult, type Issue, type VisualRead } from "@lpa/shared";
import type { OpenRouterTransport } from "./deps";
import { buildAnalysisMessages } from "./analysis-prompt";
import { callModel, type ModelTiming } from "./router";
import type { PageOutline } from "./outline";
import { computeScore } from "./scorer";

/** The Analysis as the model gave it: Issues are not yet checked against the page, so they have no pins. */
export type UncheckedAnalysis = Omit<AnalysisResult, "issues" | "note"> & { issues: Issue[] };

export type AnalysisOutcome =
  | { kind: "analysis"; result: UncheckedAnalysis }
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
  timing?: ModelTiming,
  visualRead?: VisualRead | null,
  /** Quotes from a first attempt that were not found on the page; set on the single Evidence retry. */
  failedQuotes?: string[],
): Promise<AnalysisOutcome> {
  const res = await callModel({
    transport,
    db,
    analysisId,
    step: "analysis",
    messages: buildAnalysisMessages(outline, visualRead, failedQuotes),
    schema: modelAnalysisSchema,
    signal,
    ...timing,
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
