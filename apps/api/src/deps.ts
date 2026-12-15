/** The two replaceable dependencies behind the testing seam. Later tickets flesh these out. */
export type RenderResult = { kind: "unreadable"; reason: string } | { kind: "rendered"; title: string };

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
}

export interface Bindings {
  DB: D1Database;
  OPENROUTER_API_KEY: string;
}

export type Env = { Bindings: Bindings };
