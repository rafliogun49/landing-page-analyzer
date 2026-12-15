import type { OpenRouterTransport } from "./deps";
import type { ModelConfig } from "./models";

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export interface Usage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
}

/** One request to one model. `ok` means a text answer came back; whether it is valid is the caller's concern. */
export type CallResult = { latencyMs: number; usage: Usage } & (
  | { status: "ok"; content: string }
  | { status: "error" | "timeout"; error: string; content?: string }
);

const num = (v: unknown) => (typeof v === "number" ? v : null);

export function parseUsage(body: any): Usage {
  const u = body?.usage;
  return {
    promptTokens: num(u?.prompt_tokens),
    completionTokens: num(u?.completion_tokens),
    totalTokens: num(u?.total_tokens),
    costUsd: num(u?.cost),
  };
}

/** Sends one JSON-mode chat completion. Never throws: failures come back as `error` or `timeout`. */
export async function callOpenRouter(
  transport: OpenRouterTransport,
  cfg: ModelConfig,
  messages: ChatMessage[],
  signal?: AbortSignal,
): Promise<CallResult> {
  const started = Date.now();
  const timeout = AbortSignal.timeout(cfg.timeoutMs);
  const body = {
    model: cfg.model,
    messages,
    response_format: { type: "json_object" },
    reasoning: cfg.reasoning,
    max_tokens: cfg.maxTokens,
    temperature: 0.2,
    provider: { require_parameters: true },
  };
  try {
    const res = await transport(body, signal ? AbortSignal.any([signal, timeout]) : timeout);
    const latencyMs = Date.now() - started;
    const json = res.body as any;
    const usage = parseUsage(json);
    const content = json?.choices?.[0]?.message?.content;
    if (!res.ok || json?.error || typeof content !== "string") {
      const message = json?.error?.message ?? `OpenRouter answered HTTP ${res.status} without a message`;
      return { status: "error", error: `${res.status}: ${message}`, latencyMs, usage };
    }
    if (json.choices[0].finish_reason === "length") {
      return { status: "error", error: "Output cut off at max_tokens", content, latencyMs, usage };
    }
    return { status: "ok", content, latencyMs, usage };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const usage = parseUsage(null);
    if (timeout.aborted) return { status: "timeout", error: `No answer within ${cfg.timeoutMs} ms`, latencyMs, usage };
    return { status: "error", error: err instanceof Error ? err.message : String(err), latencyMs, usage };
  }
}
