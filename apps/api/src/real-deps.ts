import type { Bindings, Deps } from "./deps";

/** Production dependencies. Still stubs: the real renderer and OpenRouter transport arrive in later tickets. */
export function realDeps(env: Bindings): Deps {
  return {
    renderer: { render: async () => ({ kind: "unreadable", reason: "not_implemented" }) },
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
