import type { RenderedPage } from "@lpa/shared";

/** Roughly 12k tokens at ~4 characters per token. */
export const MAX_OUTLINE_CHARS = 48_000;
export const FOLD_PX = 900;
export const MIN_WORDS = 80;

export interface OutlineSection {
  /** The h1/h2 text that opens the Section, or "Top of page" for text before the first heading. */
  name: string;
  aboveFold: boolean;
  lines: string[];
}

/** The page as a model reads it: `text` goes into prompts, `sections` and `counts` are for callers. */
export interface PageOutline {
  sections: OutlineSection[];
  counts: { sections: number; words: number; buttons: number };
  text: string;
}

const COOKIE =
  /cookie|consent|(accept|reject|allow|decline|deny) (all|necessary|essential|optional)|manage (my )?(preferences|choices)|privacy (preferences|choices|settings)|gdpr/i;
const isConsent = (text: string) => text.length < 500 && COOKIE.test(text);
const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

type Block = RenderedPage["textBlocks"][number];

/** Drops wrapper blocks that merely repeat the text of blocks nested inside them (and exact repeats). */
function leafBlocks(blocks: Block[]): Block[] {
  const sorted = [...blocks].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const inside = (a: Block, b: Block) =>
    a.box.x >= b.box.x - 1 &&
    a.box.y >= b.box.y - 1 &&
    a.box.x + a.box.width <= b.box.x + b.box.width + 1 &&
    a.box.y + a.box.height <= b.box.y + b.box.height + 1;
  const seen = new Set<string>();
  const out: Block[] = [];
  for (const b of sorted) {
    if (sorted.some((a) => a !== b && a.text.length < b.text.length && b.text.includes(a.text) && inside(a, b))) continue;
    const key = `${b.text}@${Math.round(b.box.y)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(b);
  }
  return out;
}

const unique = <T>(items: T[], key: (t: T) => string) => {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = key(i);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

export function buildOutline(page: RenderedPage): PageOutline {
  const kept = leafBlocks(page.textBlocks).filter((b) => !isConsent(b.text));

  const sections: OutlineSection[] = [];
  let words = 0;
  for (const b of kept) {
    const isHeading = b.tag === "h1" || b.tag === "h2";
    if (isHeading || sections.length === 0) {
      sections.push({ name: isHeading ? b.text : "Top of page", aboveFold: b.box.y < FOLD_PX, lines: [] });
      if (isHeading) {
        words += wordCount(b.text);
        continue;
      }
    }
    sections.at(-1)!.lines.push(b.text);
    words += wordCount(b.text);
  }

  const buttons = unique(page.buttons.filter((b) => !isConsent(b.text)), (b) => b.text);
  const links = unique(page.links.filter((l) => !isConsent(l.text)), (l) => `${l.text}|${l.href}`);
  const fields = unique(page.formFields, (f) => f.label);
  const alts = unique(page.images, (i) => i.alt);

  const head = [`# ${page.title}`, ...(page.metaDescription ? [`Meta description: ${page.metaDescription}`] : []), ""];
  const sectionTexts = sections.map((s) => [`## ${s.name}${s.aboveFold ? " (above the fold)" : ""}`, ...s.lines, ""].join("\n"));
  const extras = [
    buttons.length ? ["## Buttons", ...buttons.map((b) => `- ${b.text}`), ""].join("\n") : "",
    fields.length ? ["## Form fields", ...fields.map((f) => `- ${f.label}`), ""].join("\n") : "",
    alts.length ? ["## Image alt text", ...alts.map((i) => `- ${i.alt}`), ""].join("\n") : "",
    links.length ? ["## Links", ...links.map((l) => `- ${l.text} -> ${l.href}`), ""].join("\n") : "",
  ].filter(Boolean);

  // Budget: head, then Sections in page order, then extras; whatever does not fit is cut.
  let text = head.join("\n");
  const add = (piece: string) => {
    if (text.length + piece.length + 1 <= MAX_OUTLINE_CHARS) {
      text += `\n${piece}`;
      return true;
    }
    return false;
  };
  const reserve = Math.min(6_000, extras.join("\n").length);
  for (const s of sectionTexts) {
    if (text.length + s.length + reserve + 1 > MAX_OUTLINE_CHARS) break;
    add(s);
  }
  for (const e of extras) {
    if (!add(e)) {
      const room = MAX_OUTLINE_CHARS - text.length - 1;
      if (room > 200) text += `\n${e.slice(0, room)}`;
      break;
    }
  }
  text = text.slice(0, MAX_OUTLINE_CHARS);

  return { sections, counts: { sections: sections.length, words, buttons: buttons.length }, text };
}
