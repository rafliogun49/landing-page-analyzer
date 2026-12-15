import type { ZodType } from "zod";
import type { OpenRouterTransport } from "./deps";
import { imagePlaceholders } from "./image-placeholder";
import { logLlmCall } from "./llm-log";
import { CHAINS, CHAIN_BUDGET_MS, type ModelConfig, type Step } from "./models";
import { callOpenRouter, parseUsage, type CallResult, type ChatMessage } from "./openrouter-call";

export interface ModelTiming {
  /** Overrides every model's timeout; tests use it to avoid waiting 45 s. */
  timeoutMs?: number;
  /** Total time for the whole chain; defaults to CHAIN_BUDGET_MS for the step. Tests shorten it. */
  budgetMs?: number;
}

export interface ModelRequest<T> extends ModelTiming {
  transport: OpenRouterTransport;
  db: D1Database;
  analysisId: string;
  step: Step;
  messages: ChatMessage[];
  schema: ZodType<T>;
  signal?: AbortSignal;
}

export type ModelResult<T> = { ok: true; value: T; model: string } | { ok: false; error: string };

/** Models sometimes wrap JSON in a markdown fence even in JSON mode. */
const stripFence = (s: string) => s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

/** Some models wrap the one answer object in a single-element array. */
const unwrap = (json: unknown) => (Array.isArray(json) && json.length === 1 ? json[0] : json);

/**
 * Model Router: tries each model in the step's chain until one returns output that parses and
 * passes `schema`. Every attempt is logged in llm_calls. Never throws.
 */
export async function callModel<T>(req: ModelRequest<T>): Promise<ModelResult<T>> {
  const errors: string[] = [];
  let attempt = 0;
  const loggedInput = imagePlaceholders(req.messages);
  const deadline = Date.now() + (req.budgetMs ?? CHAIN_BUDGET_MS[req.step]);
  for (const base of CHAINS[req.step]) {
    if (req.signal?.aborted) break;
    const cfg: ModelConfig = { ...base, ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}) };
    attempt++;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      const result: CallResult = {
        status: "error",
        error: "Time budget for this step was used up before this model was tried",
        latencyMs: 0,
        usage: parseUsage(null),
      };
      await logLlmCall(req.db, { analysisId: req.analysisId, step: req.step, model: cfg.model, attempt, input: loggedInput, result });
      errors.push(`${cfg.model}: ${result.error}`);
      break;
    }
    cfg.timeoutMs = Math.min(cfg.timeoutMs, remaining);
    const result = await callOpenRouter(req.transport, cfg, req.messages, req.signal);
    const log = { analysisId: req.analysisId, step: req.step, model: cfg.model, attempt, input: loggedInput, result };

    if (result.status !== "ok") {
      await logLlmCall(req.db, log);
      errors.push(`${cfg.model}: ${result.error}`);
      continue;
    }

    let json: unknown;
    try {
      json = unwrap(JSON.parse(stripFence(result.content)));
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
