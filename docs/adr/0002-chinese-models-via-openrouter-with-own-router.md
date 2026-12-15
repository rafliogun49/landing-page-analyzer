# Chinese models via OpenRouter, behind our own fallback router

Every LLM call goes through OpenRouter's OpenAI-compatible API, using Chinese models only. It runs in two steps. First a vision model writes a **Visual Read** from the screenshots. Then DeepSeek V4 Pro writes the **Analysis** from the page outline plus the Visual Read. DeepSeek is the judge we wanted for cost and quality, but it can't read images, which is why a separate vision step exists.

Each step has an ordered fallback chain, and each fallback comes from a different vendor:

- **Visual Read:** `qwen/qwen3.7-plus` → `z-ai/glm-5.4` → `moonshotai/kimi-k2.6`
- **Analysis:** `deepseek/deepseek-v4-pro` → `qwen/qwen4-max` → `z-ai/glm-5.4`

## Considered Options

- **OpenRouter's built-in `models: [...]` fallback**: rejected. It only fails over on errors and outages. It can't tell when a response has broken JSON or fails schema validation, and it hides failed attempts. The brief requires every LLM call to be logged. Our router therefore moves to the next model on an error, a timeout or invalid output, and writes each attempt to `llm_calls`. Within a single model, OpenRouter still fails over between providers on its own.
- **One vision model doing the whole Analysis**: rejected. It would drop DeepSeek, and it would give one model two jobs in a single prompt.

## Consequences

- Token counts and cost for the log table come from the `usage` field of each OpenRouter response.
- Structured output support differs between providers, so every response is validated against a schema in code, and a failed validation counts as a failed attempt.
