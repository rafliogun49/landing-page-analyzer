import type { ZodType } from "zod";
import type { OpenRouterTransport } from "./deps";
import { imagePlaceholders } from "./image-placeholder";
import { logLlmCall } from "./llm-log";
import { CHAINS, type Step } from "./models";
import { callOpenRouter, type ChatMessage } from "./openrouter-call";

export interface ModelRequest<T> {
  transport: OpenRouterTransport;
  db: D1Database;
  analysisId: string;
  step: Step;
  messages: ChatMessage[];
  schema: ZodType<T>;
  signal?: AbortSignal;
  /** Overrides every model's timeout; tests use it to avoid waiting 45 s. */
  timeoutMs?: number;
}

export type ModelResult<T> = { ok: true; value: T; model: string } | { ok: false; error: string };

/** Models sometimes wrap JSON in a markdown fence even in JSON mode. */
const stripFence = (s: string) => s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

/**
 * Model Router: tries each model in the step's chain until one returns output that parses and
 * passes `schema`. Every attempt is logged in llm_calls. Never throws.
 */
export async function callModel<T>(req: ModelRequest<T>): Promise<ModelResult<T>> {
  const errors: string[] = [];
  let attempt = 0;
  const loggedInput = imagePlaceholders(req.messages);
  for (const base of CHAINS[req.step]) {
    if (req.signal?.aborted) break;
    const cfg = req.timeoutMs ? { ...base, timeoutMs: req.timeoutMs } : base;
    attempt++;
    const result = await callOpenRouter(req.transport, cfg, req.messages, req.signal);
    const log = { analysisId: req.analysisId, step: req.step, model: cfg.model, attempt, input: loggedInput, result };

    if (result.status !== "ok") {
      await logLlmCall(req.db, log);
      errors.push(`${cfg.model}: ${result.error}`);
      continue;
    }

    let json: unknown;
    try {
      json = JSON.parse(stripFence(result.content));
    } catch {
      await logLlmCall(req.db, { ...log, invalid: "Output is not valid JSON" });
      errors.push(`${cfg.model}: Output is not valid JSON`);
      continue;
    }
    const parsed = req.schema.safeParse(json);
    if (!parsed.success) {
      const invalid = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      await logLlmCall(req.db, { ...log, invalid });
      errors.push(`${cfg.model}: ${invalid}`);
      continue;
    }

    await logLlmCall(req.db, log);
    return { ok: true, value: parsed.data, model: cfg.model };
  }
  return { ok: false, error: errors.join(" | ") || "Aborted" };
}
