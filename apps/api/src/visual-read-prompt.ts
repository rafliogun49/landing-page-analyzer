import type { RenderedPage } from "@lpa/shared";
import type { ChatMessage, ContentPart } from "./openrouter-call";

/** The Visual Read prompt. The README quotes this file, so keep it readable. */
export const VISUAL_READ_SYSTEM_PROMPT = `You are a design reviewer looking at screenshots of one landing page for its owner, a small business owner who is not technical.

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
{"firstScreen":"...","ctaProminence":"...","visualHierarchy":"...","contrast":"...","clutter":"...","imageryFit":"..."}`;

const jpeg = (base64: string) => `data:image/jpeg;base64,${base64}`;

/** Labels and images, in order: the first screen, then each scroll tile. The base64 is reused as is, not re-encoded. */
export function buildVisualReadMessages(page: RenderedPage): ChatMessage[] {
  const parts: ContentPart[] = [{ type: "text", text: "first screen" }, { type: "image_url", image_url: { url: jpeg(page.screenshots.first) } }];
  page.screenshots.tiles.forEach((tile, i) => {
    parts.push({ type: "text", text: `scroll ${i + 1}` }, { type: "image_url", image_url: { url: jpeg(tile) } });
  });
  return [
    { role: "system", content: VISUAL_READ_SYSTEM_PROMPT },
    { role: "user", content: parts },
  ];
}
