# Landing Page Analyzer

Paste the address of a landing page. In about 30 seconds you get a **Score** out of 100, a plain-English summary of what the page offers, and 3 to 5 **Issues**, each pinned to the exact words on your page with a concrete fix. Built for the KPI Media technical test with React + Vite, Hono and Cloudflare Workers.

**Live app: https://landing-page-analyzer.soekabahasamail.workers.dev** (opened and checked from a fresh browser session; no sign-up)

Terms used below (Landing Page, Primary Action, Score, Criterion, Issue, Evidence, Visual Read, Unreadable) are defined in [GLOSSARY.md](GLOSSARY.md). Design decisions are in [docs/adr](docs/adr).

## How it works

One request, streamed to the browser as it progresses (Server-Sent Events). The Worker runs these steps:

1. **Load.** A real Chrome (Cloudflare Browser Rendering) opens the page at 1440 px wide, so JavaScript-built pages are read as visitors see them. It captures the visible text, buttons, form fields, image alt text and links with their positions, a first-screen screenshot at full sharpness, and up to four smaller scroll screenshots.
2. **Read.** The text is turned into a compact outline: sections opened by each heading, marked "(above the fold)" when a visitor sees them without scrolling, followed by buttons, form fields, alt text and links.
3. **Look.** The **Visual Read**: a vision model looks at the screenshots and writes down what it sees (first impression, CTA prominence, hierarchy, contrast, clutter, imagery). It describes; it does not judge or score.
4. **Analyze.** A text model gets the outline plus the Visual Read, infers the **Primary Action** first, then rates five Criteria and writes 3 to 5 Issues, all judged against that action.
5. **Check evidence.** Every Issue's quote is checked against the real page text (see below). Quotes that are not on the page are dropped.
6. **Score.** The Worker, not the model, computes the Score from the ratings (see below).

If the page cannot be judged the Analysis ends as **Unreadable** with a plain-language reason and no Score.

### Model Router

Models are called through OpenRouter. Each step has a chain of models from different vendors, in [apps/api/src/models.ts](apps/api/src/models.ts). If a model errors, times out (45 s), or returns JSON that fails schema validation, the router moves to the next model in the chain. Every attempt, successful or not, is written to the `llm_calls` table (sample below).

| Step | Chain (tried in order) |
|---|---|
| Visual Read | `qwen/qwen3.7-plus` then `z-ai/glm-5.4` then `moonshotai/kimi-k2.6` |
| Analysis | `deepseek/deepseek-v4-pro` then `qwen/qwen4-max` then `z-ai/glm-5.4` |

If the whole Visual Read chain fails, the Analysis still runs from text alone and the page says it could not look at the design. If the whole Analysis chain fails, the run stops with a plain message ("The AI models couldn't finish analyzing this page. Please try again shortly."). Each chain also has a total time budget (Visual Read 60 s, Analysis 90 s); later models get only the time that is left, and a model skipped for lack of time is logged as an error row. Why these models and this router: [ADR 0002](docs/adr/0002-chinese-models-via-openrouter-with-own-router.md).

### Evidence check

Models like to paraphrase. Each Issue must carry **Evidence**: a quote copied word for word from the page. The matcher tolerates only whitespace, curly versus straight quotes and letter case, and searches the page's text blocks, headings, buttons, links, form labels and image alt text. A matched text block also gives the position used to pin the Issue on the screenshot.

- Issues whose quote does not match are dropped.
- If fewer than 3 Issues survive, the model is asked once more with the list of failed quotes (the retry message is quoted at the end of the prompts section).
- If there are still fewer than 3, the Analysis keeps what matched and tells the user how many Issues it could verify.

### Unreadable

An Analysis ends **Unreadable**, with no Score, when:

| Reason | Meaning |
|---|---|
| `load_failed` | The page could not be opened. |
| `timeout` | The page took too long to load (25 s limit). |
| `not_html` | The address is a file or something that is not a web page. |
| `blocked` | A bot wall, captcha or access-denied page was served instead of the page. |
| `too_little_content` | Fewer than 80 words of visible text. |
| `insufficient_content` | The model judged the page too thin to say what it offers (login page, error page). |

## How the Score is decided

The model only rates each Criterion from 1 (very poor) to 5 (excellent) and gives a one-sentence reason. It never writes the total. The Worker calculates it in [apps/api/src/scorer.ts](apps/api/src/scorer.ts), so the same ratings always give the same Score.

| Criterion | Weight | What it asks |
|---|---|---|
| Offer clarity | 25 | Is it clear what is offered, to whom, and why it is worth it? |
| Primary Action | 25 | Is the one action obvious, specific and easy to find? |
| Trust & proof | 20 | Reviews, numbers, logos, guarantees, real people. |
| Visual hierarchy | 15 | Does the layout lead the eye to the Primary Action? |
| Friction & objections | 15 | Price, effort, risk, unanswered questions, distracting links, long forms. |

```
Score = round( sum over criteria of  weight x (rating - 1) / 4 )
```

A rating of 1 earns 0 of the criterion's weight, 3 earns half, 5 earns all of it. Weights add up to 100, so all 5s give 100 and all 1s give 0.

| Score | Band |
|---|---|
| 85 to 100 | Strong |
| 70 to 84 | Solid |
| 50 to 69 | Needs work |
| 0 to 49 | Losing visitors |

Worked example: ratings 5, 5, 4, 5, 4 give 25 + 25 + 15 + 15 + 11.25 = 91.25, rounded to **91 (Strong)**.

Language models are not perfectly repeatable. The same page can move a few points between runs (before the fixes below, the KPI Media landing-pages page scored 91 on one run and 71 on another). The scoring formula is exact; the ratings it is fed are a model's judgment.

To narrow that, both models are called at temperature 0 and the Analysis prompt carries short rating anchors (what a 1, 3 and 5 mean for each Criterion). Result on the live app: the same landing-pages page scored **85 and 81** on two runs 40 s apart, and **85** on a third. The ratings differed by one point in a single Criterion (friction, 4 versus 3) between the first two runs. That is a spread of 4 points instead of 20, not zero: temperature 0 does not make hosted models perfectly repeatable, and the Issues the model chooses to list still vary from run to run.

## The prompts, in full

These are copied word for word from [apps/api/src/visual-read-prompt.ts](apps/api/src/visual-read-prompt.ts) and [apps/api/src/analysis-prompt.ts](apps/api/src/analysis-prompt.ts). A test (`apps/api/test/readme.test.ts`) fails if this README and the source drift apart.

### Visual Read (system prompt)

The user message is the screenshots, each preceded by a text label: "first screen", then "scroll 1", "scroll 2" and so on.

````text
You are a design reviewer looking at screenshots of one landing page for its owner, a small business owner who is not technical.

You receive the first screen, which is what a visitor sees before scrolling, at full sharpness. After it come smaller scroll images that show the rest of the page from top to bottom. Each image has a label before it: "first screen", then "scroll 1", "scroll 2" and so on.

Describe what you see in plain English, in one or two sentences per field. Describe the page; do not give advice and do not score it. Be specific: name the element ("the blue Start free trial button", "the grey subtitle") and where it is. If you cannot see something, say so rather than guessing.

Fields:
- firstScreen: the impression a visitor gets in the first seconds. What stands out, and what is the page clearly about?
- ctaProminence: how prominent the main call-to-action button is. Its size, colour, position and whether it competes with other buttons.
- visualHierarchy: where the eye goes first, second and third, and whether that order leads to the call-to-action.
- contrast: text or buttons that are hard to read because of colour, size or the background behind them.
- clutter: whether the first screen and the rest of the page feel crowded, or calm and well spaced.
- imageryFit: whether the photos, illustrations and screenshots fit what the page offers.

Respond with JSON only, no markdown, in exactly this shape:
{"firstScreen":"...","ctaProminence":"...","visualHierarchy":"...","contrast":"...","clutter":"...","imageryFit":"..."}
````

### Analysis (system prompt)

The user message is `Here is the landing page outline.`, a blank line, the outline text, and, when there is one, `Visual Read of the screenshots:` followed by the six Visual Read fields.

````text
You are a conversion expert reviewing one landing page for its owner, a small business owner who is not technical. Write in plain English, whatever language the page uses.

You receive an outline of the page: its text grouped into sections, then its buttons, form fields, image alt text and links. Sections marked "(above the fold)" are what a visitor sees without scrolling. You may also receive a Visual Read: a description of the page's screenshots written by a design reviewer.

Work in this order.

1. Check there is enough to judge. If the outline is empty, only a login or error page, or too thin to say what the page offers, answer with the insufficient_content verdict and a one-sentence reason. Otherwise continue.

2. Infer the Primary Action first: the single action this page wants a visitor to take, such as booking a call, buying or signing up. Name it in plain words.

3. Judge everything against that Primary Action. Something is an Issue only if it could stop a visitor from taking the Primary Action. Do not list generic design advice.

4. Rate five criteria from 1 (very poor) to 5 (excellent), each with a one-sentence reason that points at something on the page:
   - offer_clarity: is it clear what is offered, to whom, and why it is worth it?
   - primary_action: is the Primary Action obvious, specific and easy to find?
   - trust_proof: reviews, numbers, logos, guarantees, real people.
   - visual_hierarchy: does the layout lead the eye to the Primary Action? Draw on the Visual Read (first screen, hierarchy, contrast, clutter) when there is one; otherwise judge from the text structure only.
   - friction_objections: price, effort, risk, unanswered questions, distracting links or long forms.
   Use these anchors so ratings are consistent. 3 is an ordinary, acceptable page; most pages land between 2 and 4. Give 5 or 1 only when the page clearly meets the description. 2 and 4 sit between the anchors.
   - offer_clarity: 1 = cannot tell what is offered or to whom; 3 = the offer is understandable but vague or generic; 5 = offer, audience and benefit are clear within the first screen.
   - primary_action: 1 = no clear action, or many competing ones; 3 = an action exists but is generic, repeated with different wording, or not easy to find; 5 = one specific, prominent action, repeated where it makes sense.
   - trust_proof: 1 = no proof at all; 3 = some proof, such as a few logos or claims without numbers or names; 5 = specific proof near the action, such as named reviews, numbers, guarantees or case studies.
   - visual_hierarchy: 1 = the eye has no clear path and the action is lost; 3 = readable, but the action competes with other elements or has weak contrast; 5 = the layout leads the eye straight to the action, with strong contrast and little clutter.
   - friction_objections: 1 = big barriers, such as long forms, hidden price or unanswered risks; 3 = some friction or open questions remain; 5 = effort, price and risk are low and the likely questions are answered.
   Rate honestly. Do not add a total score; it is calculated elsewhere.

5. Write 3 to 5 Issues, most damaging first. Each has:
   - severity: "high", "medium" or "low".
   - section: the name of the section the evidence comes from, such as Hero, Primary CTA, Pricing, Testimonials, Navigation or Footer.
   - evidence: a quote copied word for word from the outline, in the page's own language. Never paraphrase, translate or invent it. Keep it short, one sentence or less. If the Issue is something missing, quote the nearest text that shows the gap.
   - visual: true only if the Issue is about how the page looks rather than what it says, as the Visual Read describes it. A visual Issue still quotes the text of the element it is about, such as the button label or headline.
   - title: one plain sentence naming the Issue.
   - why: one or two sentences on how it costs the owner visitors.
   - fix: one concrete change, with example wording where it helps.

Respond with JSON only, no markdown, in exactly one of these two shapes.

When the page cannot be judged:
{"verdict":"insufficient_content","reason":"<one sentence>"}

Otherwise:
{"verdict":"analysis",
 "summary":{"offer":"<what the page offers>","audience":"<who it is for>","primaryAction":"<the Primary Action>"},
 "criteria":{
   "offer_clarity":{"rating":1-5,"reason":"..."},
   "primary_action":{"rating":1-5,"reason":"..."},
   "trust_proof":{"rating":1-5,"reason":"..."},
   "visual_hierarchy":{"rating":1-5,"reason":"..."},
   "friction_objections":{"rating":1-5,"reason":"..."}},
 "issues":[{"severity":"high|medium|low","section":"...","evidence":"...","visual":true|false,"title":"...","why":"...","fix":"..."}]}
````

### Evidence retry (user message added after the first answer)

````text
These quotes from your previous answer do not appear on the page, word for word:
- "<each failed quote>"

Answer again. Every evidence quote must be copied exactly from the outline. Do not reuse the quotes above.
````

## Test pages

Three real pages, run on the live app, plus one Unreadable example. Full-page screenshots of the Results screen are in [docs/screenshots](docs/screenshots). Models vary a little between runs; these are the runs shown.

### 1. KPI Media: AI landing pages, Score 85 (Strong)

https://www.kpimedia.co/services/ai-websites/landing-pages

![Results for kpimedia.co landing pages](docs/screenshots/kpimedia-landing-pages.png)

A page with a clear offer and an obvious button. The model still found friction: two different primary buttons compete above the fold ("Book a strategy call" and "Order a landing page"), and there is no anchor link from the top to the pricing section. Only 2 of its Issues could be verified against the page, so the app shows that and says so in a note. (Other runs of the same page: 85 and 81, see above.)

### 2. KPI Media: Pricing, Score 81 (Solid)

https://kpimedia.co/pricing

![Results for kpimedia.co pricing](docs/screenshots/kpimedia-pricing.png)

A strong page that just misses the top band. Top Issues were small: two competing buttons on the first screen, the guarantee's eligibility criteria sit behind a link, the case study has no concrete result, and add-on pricing appears inside the calculator without context.

### 3. offeo.com, the page with clear problems, Score 48 (Losing visitors)

https://www.offeo.com/

![Results for offeo.com](docs/screenshots/offeo.png)

The page with clear problems (this is the one to look at to see what a low Score looks like). The address now serves a directory of AI tools, and the analyzer says why it loses visitors: a giveaway banner competes with the directory's main purpose, two competing buttons sit in the top right, the numbers next to each tool are unexplained, and only one tool carries a "Verified" badge with no explanation. Its last Issue quotes the search box placeholder, which is found on the page but has no pin (see Limits).

### Also tried: an Unreadable page

https://www.helpling.com/ (another KPI Media client) returned only 16 words of visible text, so the analyzer refuses to score it and says why instead of guessing: [docs/screenshots/helpling.png](docs/screenshots/helpling.png).

## LLM log sample

Every model call is one row in the `llm_calls` table (Cloudflare D1), including failed and fallback attempts. Schema ([migration](apps/api/migrations/0001_init.sql) and later):

```sql
CREATE TABLE llm_calls (
  id TEXT PRIMARY KEY,
  analysis_id TEXT NOT NULL,   -- which Analysis this call belongs to
  step TEXT NOT NULL,          -- visual_read | analysis
  model TEXT NOT NULL,
  attempt INTEGER NOT NULL,    -- counts attempts across the chain, 1 = first model
  status TEXT NOT NULL CHECK (status IN ('ok', 'error', 'timeout', 'invalid')),
  input TEXT,                  -- the messages sent (images logged as placeholders)
  output TEXT,                 -- the raw model answer
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  total_tokens INTEGER,
  latency_ms INTEGER,
  cost_usd REAL,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

Rows from the live database for one normal run (kpimedia.co landing pages, Score 85), columns trimmed:

| step | model | attempt | status | latency | tokens in/out | cost |
|---|---|---|---|---|---|---|
| visual_read | qwen/qwen3.7-plus | 1 | ok | 7.6 s | 4104 / 372 | $0.0022 |
| analysis | deepseek/deepseek-v4-pro | 1 | ok | 16.0 s | 3845 / 899 | $0.0050 |

An earlier run where the fallback chain was needed (club21global.com, a KPI Media client, before the parsing fixes). The first Analysis model gave no answer for 45 s, the second returned a JSON array instead of an object, the third forgot a required field. All three were logged; the app then showed an honest "couldn't finish" message instead of a made-up Score. After the fixes (a one-element array is unwrapped, a missing `visual` flag counts as false), the same page completes on the first Analysis model and scores 35 (Losing visitors):

| step | model | attempt | status | latency | error |
|---|---|---|---|---|---|
| visual_read | qwen/qwen3.7-plus | 1 | ok | 7.6 s | |
| analysis | deepseek/deepseek-v4-pro | 1 | error | 45.0 s | 200: OpenRouter answered HTTP 200 without a message |
| analysis | qwen/qwen4-max | 2 | invalid | 12.7 s | Invalid input: expected object, received array |
| analysis | z-ai/glm-5.4 | 3 | invalid | 3.4 s | issues.2.visual: Invalid input: expected boolean, received undefined (and issues.4.visual) |

### Sample `input` and `output`

From an earlier run of the kpimedia.co landing-pages page (it scored 91; the prompts have since gained the rating anchors above).

`visual_read` row, `input` (trimmed: the system prompt above, then the images as logged placeholders):

```json
[{"role":"system","content":"You are a design reviewer looking at screenshots of one landing page…"},
 {"role":"user","content":[
   {"type":"text","text":"first screen"},{"type":"image_url","image_url":{"url":"[image: first-screen 1440×900 jpeg, 95 KB]"}},
   {"type":"text","text":"scroll 1"},{"type":"image_url","image_url":{"url":"[image: scroll-1 720×900 jpeg, 36 KB]"}},
   …]}]
```

`visual_read` row, `output` (complete):

```json
{
  "firstScreen": "The first screen shows a dark navy background with a large white headline 'Landing pages that qualify leads before sales calls.' and a yellow 'Order a landing page' button. A phone mockup on the right displays an interactive form, clearly showing the service offered.",
  "ctaProminence": "The main call-to-action is a bright yellow 'Order a landing page' button positioned below the headline text, making it stand out against the dark background. A secondary grey outlined button 'See how it works' sits next to it, and another yellow 'Book a strategy call' button is in the top right navigation.",
  "visualHierarchy": "The eye goes first to the large white headline, then to the yellow CTA button, and third to the phone mockup on the right. This order effectively leads the visitor from understanding the offer to taking action.",
  "contrast": "Text contrast is strong with white and light grey text on the dark navy background. The yellow buttons have high contrast against both the dark background and the white sections of the page.",
  "clutter": "The first screen feels calm and well-spaced with clear separation between the headline, description, buttons, and phone mockup. The rest of the page maintains good spacing between sections, though some sections like the features list are denser.",
  "imageryFit": "The phone mockups showing interactive forms fit perfectly with the service being offered - conversion landing pages with step-by-step qualifying forms. The screenshots of actual built pages in the portfolio section also demonstrate the product effectively."
}
```

`analysis` row, `input` (trimmed: the system prompt above, then the user message):

```text
Here is the landing page outline.

# Conversion Landing Pages from S$500 | KPI Media
Meta description: Interactive landing pages that qualify leads one question at a time, for B2B, healthcare and education. Built by an ads agency. S$500 a page.

## Top of page (above the fold)
Services
Solutions
…
Order a landing page
See how it works
S$500 a page
…
```

`analysis` row, `output` (trimmed to the first Issue):

```json
{
  "verdict": "analysis",
  "summary": {
    "offer": "Interactive landing pages that qualify leads through one-question-at-a-time forms, built by an ads agency.",
    "audience": "B2B, healthcare and education businesses running paid ad campaigns.",
    "primaryAction": "Order a landing page"
  },
  "criteria": {
    "offer_clarity": { "rating": 5, "reason": "The headline 'Landing pages that qualify leads before sales calls' and the phone mockup make the offer instantly clear." },
    "primary_action": { "rating": 5, "reason": "The bright yellow 'Order a landing page' button is prominent above the fold and repeated in the navigation." },
    "trust_proof": { "rating": 4, "reason": "Strong proof includes a specific 2% to 7-8% lift from their own site, client examples, and '8th fastest-growing company' award, though no client testimonials." },
    "visual_hierarchy": { "rating": 5, "reason": "The eye flows naturally from the headline to the yellow CTA button to the phone mockup, with strong contrast and calm spacing." },
    "friction_objections": { "rating": 4, "reason": "Price is clear at S$500, the FAQ answers key concerns, but the 'Order a landing page' button jumps to a pricing calculator rather than a direct purchase." }
  },
  "issues": [
    {
      "severity": "medium",
      "section": "Hero",
      "evidence": "Order a landing page",
      "visual": false,
      "title": "The primary CTA button label promises an order but leads to a pricing calculator",
      "why": "A visitor ready to buy clicks 'Order a landing page' expecting a checkout, but lands on a multi-step pricing form instead. This mismatch can cause frustration and drop-off from high-intent buyers.",
      "fix": "Rename the button to 'Price my pages' or 'Get a quote' to match the destination, and add a separate 'Order now' option for visitors who already know they want one page at S$500."
    },
    …3 more Issues
  ]
}
```

Per Analysis the real cost is roughly half a cent to a cent and a half (about $0.006 for the run above).

## Run it yourself

Requirements: Node 22+, pnpm 10, Google Chrome (for local rendering fixtures only), a Cloudflare account (`wrangler login`) and an [OpenRouter](https://openrouter.ai) key.

```bash
pnpm install --frozen-lockfile
echo "OPENROUTER_API_KEY=sk-or-..." > apps/api/.dev.vars   # gitignored
pnpm --filter @lpa/api db:migrate:local
pnpm dev:api        # Worker on :8787 (Browser Rendering runs remotely)
pnpm dev:web        # Vite dev server
```

Tests and types (no network, no API key needed; tests use a real local D1 and fake renderer and model):

```bash
pnpm test           # Vitest in the Workers runtime
pnpm typecheck
```

Deploy:

```bash
pnpm --filter @lpa/api db:migrate:remote
npx wrangler secret put OPENROUTER_API_KEY   # from apps/api
pnpm release        # builds the web app, then wrangler deploy
```

Regenerate the results screenshots against the live app (from `apps/api`):

```bash
node --experimental-strip-types scripts/capture-results.ts <page-url> ../../docs/screenshots/<name>.png
```

## Limits

The app runs on the Cloudflare Workers **Free plan** on purpose ([ADR 0003](docs/adr/0003-workers-free-plan-limits.md)):

- Browser Rendering allows 10 browser-minutes a day, and one new browser every 20 seconds. Two Analyses started close together can hit the limit; the app shows "busy, retrying" and retries once. After that it asks the visitor to try again in a minute.
- Free-plan Workers have a small CPU budget, so the Worker keeps JSON and image handling lean (screenshots are passed on as base64 without re-encoding).
- Pages behind a login, a captcha or aggressive bot protection come back Unreadable. Pins are only placed within the captured screenshots (about the first 8,100 px of the page: the first screen plus up to four scroll tiles). Evidence found only in a button, link, form label or image alt text is kept as a verified Issue but has no pin, because there is no text block position to point at.
- Scores come from language models, so the same page can differ by several points between runs.
