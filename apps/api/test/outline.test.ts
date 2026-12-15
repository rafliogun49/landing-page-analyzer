import { describe, expect, it } from "vitest";
import { renderedPageSchema, type RenderedPage } from "@lpa/shared";
import { buildOutline, MAX_OUTLINE_CHARS } from "../src/outline";
import healthy from "./fixtures/healthy-notion.json";

const box = (y: number) => ({ x: 0, y, width: 600, height: 30 });
const block = (tag: string, text: string, y: number) => ({ tag, text, box: box(y) });
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

function pageWith(over: Partial<RenderedPage>): RenderedPage {
  return renderedPageSchema.parse({
    url: "https://example.com/",
    title: "Acme Plumbing",
    metaDescription: "Fast local plumbers",
    page: { width: 1440, height: 3000 },
    textBlocks: [],
    headings: [],
    buttons: [],
    links: [],
    formFields: [],
    images: [],
    screenshots: { first: "", tiles: [] },
    ...over,
  });
}

describe("buildOutline", () => {
  const page = pageWith({
    textBlocks: [
      block("h1", "Fix leaks fast", 100),
      block("p", words(40), 160),
      block("h2", "Pricing", 1500),
      block("p", words(40), 1560),
    ],
    buttons: [{ text: "Book a call" }, { text: "Book a call" }],
    links: [{ text: "Contact", href: "https://example.com/contact" }],
    formFields: [{ label: "Your email" }],
    images: [{ alt: "A plumber at work" }, { alt: "" }],
  });
  const outline = buildOutline(page);

  it("groups text into Sections in page order, headed by h1/h2 blocks", () => {
    expect(outline.sections.map((s) => s.name)).toEqual(["Fix leaks fast", "Pricing"]);
    expect(outline.counts).toEqual({ sections: 2, words: 84, buttons: 1 });
  });

  it("marks what sits in the first 900 px as above the fold", () => {
    expect(outline.sections.map((s) => s.aboveFold)).toEqual([true, false]);
    expect(outline.text).toMatch(/## Fix leaks fast \(above the fold\)/);
    expect(outline.text).not.toMatch(/## Pricing \(above the fold\)/);
  });

  it("includes title, meta description, buttons, links with targets, form labels and image alt text", () => {
    for (const s of ["Acme Plumbing", "Fast local plumbers", "Book a call", "Contact -> https://example.com/contact", "Your email", "A plumber at work"]) {
      expect(outline.text).toContain(s);
    }
  });

  it("drops cookie and consent banner text, and does not count its words", () => {
    const o = buildOutline(
      pageWith({
        textBlocks: [
          block("h1", "Hello there", 100),
          block("div", "We use cookies to improve your experience. Accept all cookies or manage preferences.", 850),
          block("button", "Accept all", 880),
        ],
        buttons: [{ text: "Accept all" }, { text: "Reject all" }, { text: "Get a quote" }],
      }),
    );
    expect(o.text).not.toMatch(/cookies|Accept all|Reject all/i);
    expect(o.text).toContain("Get a quote");
    expect(o.counts).toEqual({ sections: 1, words: 2, buttons: 1 });
  });

  it("caps a huge page at about 12k tokens", () => {
    const blocks = Array.from({ length: 2000 }, (_, i) => block("p", `${words(30)} ${i}`, 100 + i * 40));
    const o = buildOutline(pageWith({ textBlocks: blocks }));
    expect(o.text.length).toBeLessThanOrEqual(MAX_OUTLINE_CHARS);
    expect(MAX_OUTLINE_CHARS).toBeLessThanOrEqual(50_000);
  });

  it("builds a bounded outline from the real healthy fixture", () => {
    const o = buildOutline(renderedPageSchema.parse(healthy));
    expect(o.counts.words).toBeGreaterThan(200);
    expect(o.text.length).toBeLessThanOrEqual(MAX_OUTLINE_CHARS);
  });
});
