import type { Issue, PinnedIssue, RenderedPage } from "@lpa/shared";

/** Lowercase, straight quotes, single spaces: the tolerance applied to both the quote and the page text. */
const normalize = (s: string) =>
  s
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export interface EvidenceCheck {
  checked: PinnedIssue[];
  /** Quotes (as the model wrote them) that were not found on the page. */
  failedQuotes: string[];
}

/** The Evidence Matcher: keeps Issues whose quote is on the page and pins them to the matched block. */
export function checkEvidence(page: RenderedPage, issues: Issue[]): EvidenceCheck {
  const blocks = page.textBlocks.map((b) => ({ ...b, text: normalize(b.text) })).filter((b) => b.text);
  // One searchable string, so a quote that runs across two blocks still matches; each block remembers where it starts.
  let haystack = "";
  const starts = blocks.map((b) => {
    const start = haystack.length;
    haystack += `${b.text} `;
    return start;
  });
  const { width, height } = page.page;
  const extras = [
    ...page.headings.map((h) => h.text),
    ...page.buttons.map((b) => b.text),
    ...page.links.map((l) => l.text),
    ...page.formFields.map((f) => f.label),
    ...page.images.map((i) => i.alt),
  ].map(normalize);

  const checked: PinnedIssue[] = [];
  const failedQuotes: string[] = [];
  for (const issue of issues) {
    const quote = normalize(issue.evidence);
    const at = quote ? haystack.indexOf(quote) : -1;
    if (at < 0) {
      // Visual Issues often quote a button label or alt text, which is not in any text block: accept it, but there is nothing to pin.
      if (quote && extras.some((t) => t.includes(quote))) checked.push({ ...issue });
      else failedQuotes.push(issue.evidence);
      continue;
    }
    let i = starts.length - 1;
    while (starts[i] > at) i--;
    const { box } = blocks[i];
    checked.push({ ...issue, pin: { x: clamp(box.x / width), y: clamp(box.y / height) } });
  }
  return { checked, failedQuotes };
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));
