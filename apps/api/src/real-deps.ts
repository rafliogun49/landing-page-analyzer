import type { Bindings, Deps } from "./deps";
import { cloudflareRenderer } from "./real-renderer";

/** Production dependencies. The OpenRouter transport is still a thin stub; the Model Router arrives in a later ticket. */
export function realDeps(env: Bindings): Deps {
  return {
    renderer: cloudflareRenderer(env.BROWSER),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    openrouter: async (body, signal) => {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
    },
  };
}
