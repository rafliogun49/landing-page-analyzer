/** The one place model chains and per-model request options live (ADR 0002). */
export interface ModelConfig {
  model: string;
  /** OpenRouter `reasoning` option that turns thinking off (or as low as it goes) for this model. */
  reasoning: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
}

const TIMEOUT_MS = 45_000;

/** Each chain tries models from different vendors, in order. Add a step here to give it a chain. */
export const CHAINS = {
  visual_read: [
    { model: "qwen/qwen3.7-plus", reasoning: { effort: "none" }, maxTokens: 2048, timeoutMs: TIMEOUT_MS },
    // GLM can't switch reasoning off; "low" is the least it accepts.
    { model: "z-ai/glm-5.4", reasoning: { effort: "low" }, maxTokens: 8192, timeoutMs: TIMEOUT_MS },
    { model: "moonshotai/kimi-k2.6", reasoning: { effort: "none" }, maxTokens: 4096, timeoutMs: TIMEOUT_MS },
  ],
  analysis: [
    { model: "deepseek/deepseek-v4-pro", reasoning: { effort: "none" }, maxTokens: 4096, timeoutMs: TIMEOUT_MS },
    { model: "qwen/qwen4-max", reasoning: { effort: "none" }, maxTokens: 4096, timeoutMs: TIMEOUT_MS },
    // GLM can't switch reasoning off; "low" is the least it accepts.
    { model: "z-ai/glm-5.4", reasoning: { effort: "low" }, maxTokens: 8192, timeoutMs: TIMEOUT_MS },
  ],
} as const satisfies Record<string, readonly ModelConfig[]>;

export type Step = keyof typeof CHAINS;
