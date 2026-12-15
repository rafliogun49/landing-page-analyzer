import type { RenderedPage, UnreadableReason } from "@lpa/shared";

/**
 * What the Page Renderer found. `rate_limited` means Browser Rendering answered 429
 * (Workers Free limits, ADR 0003); the caller decides whether to retry.
 */
export type RenderResult =
  | { kind: "rendered"; page: RenderedPage }
  | { kind: "unreadable"; reason: UnreadableReason }
  | { kind: "rate_limited"; retryAfterMs?: number };

export interface PageRenderer {
  render(url: string, signal?: AbortSignal): Promise<RenderResult>;
}

/** Sends an already-built OpenRouter request body; the Model Router owns timeouts and retries. */
export type OpenRouterTransport = (
  body: unknown,
  signal?: AbortSignal,
) => Promise<{ ok: boolean; status: number; body: unknown }>;

export interface Deps {
  renderer: PageRenderer;
  openrouter: OpenRouterTransport;
  /** Waits between a 429 and its retry; replaced by a no-op in tests. */
  sleep: (ms: number) => Promise<void>;
  /** Test-only override of every model timeout. */
  modelTimeoutMs?: number;
  /** Test-only override of each step's total time budget. */
  chainBudgetMs?: number;
}

export interface Bindings {
  DB: D1Database;
  OPENROUTER_API_KEY: string;
  BROWSER: Fetcher;
}

export type Env = { Bindings: Bindings };
