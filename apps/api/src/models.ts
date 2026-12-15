/** The one place model IDs and per-model request options live (ADR 0002). */
export interface ModelConfig {
  model: string;
  /** OpenRouter `reasoning` option that turns thinking off for this model. */
  reasoning: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
}

export const ANALYSIS_MODEL: ModelConfig = {
  model: "deepseek/deepseek-v4-pro",
  reasoning: { effort: "none" },
  maxTokens: 4096,
  timeoutMs: 90_000,
};
