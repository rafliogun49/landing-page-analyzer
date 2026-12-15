import type { CallResult } from "./openrouter-call";

export interface LlmCallLog {
  analysisId: string;
  step: string;
  model: string;
  attempt: number;
  /** Request messages; images must already be replaced with placeholders. */
  input: unknown;
  result: CallResult;
  /** Set when the answer arrived but failed validation. */
  invalid?: string;
}

/** Writes one llm_calls row for one attempt. Every OpenRouter call goes through here. */
export async function logLlmCall(db: D1Database, log: LlmCallLog): Promise<void> {
  const { result } = log;
  const status = log.invalid ? "invalid" : result.status;
  const error = log.invalid ?? (result.status === "ok" ? null : result.error);
  await db
    .prepare(
      `INSERT INTO llm_calls (id, analysis_id, step, model, attempt, status, input, output,
        prompt_tokens, completion_tokens, total_tokens, latency_ms, cost_usd, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      log.analysisId,
      log.step,
      log.model,
      log.attempt,
      status,
      JSON.stringify(log.input),
      result.content ?? null,
      result.usage.promptTokens,
      result.usage.completionTokens,
      result.usage.totalTokens,
      result.latencyMs,
      result.usage.costUsd,
      error,
    )
    .run();
}
