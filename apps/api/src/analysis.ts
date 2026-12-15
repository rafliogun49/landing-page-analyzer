import { modelAnalysisSchema, type AnalysisResult, type Issue } from "@lpa/shared";
import type { OpenRouterTransport } from "./deps";
import { buildAnalysisMessages } from "./analysis-prompt";
import { logLlmCall } from "./llm-log";
import { ANALYSIS_MODEL } from "./models";
import { callOpenRouter } from "./openrouter-call";
import type { PageOutline } from "./outline";
import { computeScore } from "./scorer";

/** The Analysis as the model gave it: Issues are not yet checked against the page, so they have no pins. */
export type UncheckedAnalysis = Omit<AnalysisResult, "issues" | "note"> & { issues: Issue[] };

export type AnalysisOutcome =
  | { kind: "analysis"; result: UncheckedAnalysis }
  | { kind: "insufficient_content"; reason: string }
  | { kind: "failed"; error: string };

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

/** Models sometimes wrap JSON in a markdown fence even in JSON mode. */
const stripFence = (s: string) => s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

/** The Analysis step: one logged call to the analysis model, validated, scored in code. */
export async function runAnalysis(
  transport: OpenRouterTransport,
  db: D1Database,
  analysisId: string,
  outline: PageOutline,
  signal?: AbortSignal,
  /** Quotes from a first attempt that were not found on the page; set on the single Evidence retry. */
  failedQuotes?: string[],
): Promise<AnalysisOutcome> {
  const messages = buildAnalysisMessages(outline, failedQuotes);
  const result = await callOpenRouter(transport, ANALYSIS_MODEL, messages, signal);
  const log = { analysisId, step: "analysis", model: ANALYSIS_MODEL.model, attempt: failedQuotes ? 2 : 1, input: messages, result };

  if (result.status !== "ok") {
    await logLlmCall(db, log);
    return { kind: "failed", error: result.error };
  }

  let parsed: ReturnType<typeof modelAnalysisSchema.safeParse>;
  try {
    parsed = modelAnalysisSchema.safeParse(JSON.parse(stripFence(result.content)));
  } catch {
    await logLlmCall(db, { ...log, invalid: "Output is not valid JSON" });
    return { kind: "failed", error: "Output is not valid JSON" };
  }
  if (!parsed.success) {
    const invalid = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    await logLlmCall(db, { ...log, invalid });
    return { kind: "failed", error: invalid };
  }

  await logLlmCall(db, log);
  const out = parsed.data;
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
