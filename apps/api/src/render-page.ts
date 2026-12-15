import type { RenderedPage, UnreadableReason } from "@lpa/shared";

/** The slice of a puppeteer Page we use, so both `@cloudflare/puppeteer` and `puppeteer-core` pages fit. */
export interface PageLike {
  setViewport(v: { width: number; height: number; deviceScaleFactor?: number }): Promise<void>;
  goto(
    url: string,
    opts: { waitUntil: "domcontentloaded"; timeout: number },
  ): Promise<{ status(): number; headers(): Record<string, string> } | null>;
  waitForNetworkIdle(opts: { idleTime: number; timeout: number }): Promise<void>;
  evaluate<A extends unknown[], R>(fn: (...args: A) => R | Promise<R>, ...args: A): Promise<R>;
  screenshot(opts: {
    type: "jpeg";
    quality: number;
    clip: { x: number; y: number; width: number; height: number };
    captureBeyondViewport?: boolean;
    encoding: "base64";
  }): Promise<string>;
}

export type PageRender = { kind: "rendered"; page: RenderedPage } | { kind: "unreadable"; reason: UnreadableReason };

export const VIEWPORT = { width: 1440, height: 900 };
export const TOTAL_MS = 30_000;
export const MAX_PAGE_HEIGHT = 20_000;
export const TILE_HEIGHT = 1800;
export const MAX_TILES = 4;

const BLOCK_TEXT = /just a moment|checking your browser|attention required|access denied|verify you are (a )?human|captcha|has been denied|press (&|and) hold|enable javascript and cookies|are you a robot/i;

/** True when a loaded page is a bot challenge or access wall rather than the real Landing Page. */
export function looksBlocked(p: Pick<RenderedPage, "title" | "textBlocks">): boolean {
  return p.textBlocks.length < 40 && BLOCK_TEXT.test(`${p.title} ${p.textBlocks.map((b) => b.text).join(" ")}`);
}

/** Runs inside the browser. Must stay self-contained: no imports or closures. */
function extractPage() {
  const vis = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > 0;
  };
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const sy = window.scrollY;
  const sx = window.scrollX;
  const textBlocks: { text: string; tag: string; box: { x: number; y: number; width: number; height: number } }[] = [];
  const seen = new Set<Element>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue;
    const block = parent.closest("h1,h2,h3,h4,h5,h6,p,li,a,button,label,td,th,blockquote,figcaption,span,div") ?? parent;
    if (seen.has(block) || !vis(block)) continue;
    seen.add(block);
    const text = clean(block.textContent);
    if (!text || text.length > 600) continue;
    const r = block.getBoundingClientRect();
    textBlocks.push({
      text,
      tag: block.tagName.toLowerCase(),
      box: { x: Math.round(r.left + sx), y: Math.round(r.top + sy), width: Math.round(r.width), height: Math.round(r.height) },
    });
    if (textBlocks.length >= 400) break;
  }
  const all = (sel: string) => Array.from(document.querySelectorAll(sel)).filter(vis);
  return {
    title: clean(document.title),
    metaDescription: clean(document.querySelector('meta[name="description"]')?.getAttribute("content")),
    width: Math.round(document.documentElement.scrollWidth),
    height: Math.round(document.documentElement.scrollHeight),
    textBlocks,
    headings: all("h1,h2,h3,h4,h5,h6")
      .map((e) => ({ level: Number(e.tagName[1]), text: clean(e.textContent) }))
      .filter((h) => h.text),
    buttons: all('button,[role="button"],input[type="submit"],input[type="button"]')
      .map((e) => ({ text: clean(e.textContent || (e as HTMLInputElement).value || e.getAttribute("aria-label")) }))
      .filter((b) => b.text),
    links: all("a[href]")
      .map((e) => ({ text: clean(e.textContent || e.getAttribute("aria-label")), href: (e as HTMLAnchorElement).href }))
      .filter((l) => l.text || l.href),
    formFields: all("input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,select")
      .map((e) => {
        const id = e.getAttribute("id");
        const lab = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : e.closest("label");
        return {
          label: clean(lab?.textContent || e.getAttribute("aria-label") || e.getAttribute("placeholder") || e.getAttribute("name")),
        };
      })
      .filter((f) => f.label),
    images: Array.from(document.images)
      .map((i) => ({ alt: clean(i.alt) }))
      .filter((i) => i.alt),
  };
}

async function scrollToBottom(maxHeight: number) {
  const step = 600;
  let y = 0;
  while (y < Math.min(document.documentElement.scrollHeight, maxHeight)) {
    window.scrollTo(0, y);
    y += step;
    await new Promise((r) => setTimeout(r, 150));
  }
  window.scrollTo(0, 0);
}

class TimeoutError extends Error {}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timer = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new TimeoutError("deadline")), ms);
  });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

function isTimeout(err: unknown) {
  return err instanceof TimeoutError || (err instanceof Error && (err.name === "TimeoutError" || /timeout/i.test(err.message)));
}

/** Loads the page like a visitor: waits for it to settle, scrolls to the footer, extracts what is visible. */
export async function renderPage(page: PageLike, url: string, opts: { captureBlocked?: boolean } = {}): Promise<PageRender> {
  try {
    return await withDeadline(doRender(page, url, opts), TOTAL_MS);
  } catch (err) {
    return { kind: "unreadable", reason: isTimeout(err) ? "timeout" : "load_failed" };
  }
}

async function doRender(page: PageLike, url: string, opts: { captureBlocked?: boolean }): Promise<PageRender> {
  await page.setViewport({ ...VIEWPORT, deviceScaleFactor: 1 });
  const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
  const status = resp?.status() ?? 0;
  const contentType = (resp?.headers()["content-type"] ?? "").toLowerCase();
  if (contentType && !/html|xml/.test(contentType)) return { kind: "unreadable", reason: "not_html" };
  const blockedStatus = status === 401 || status === 403 || status === 429 || status === 503;
  if (blockedStatus && !opts.captureBlocked) return { kind: "unreadable", reason: "blocked" };
  if ((status >= 400 && !blockedStatus) || status === 0) return { kind: "unreadable", reason: "load_failed" };

  await page.waitForNetworkIdle({ idleTime: 500, timeout: 8_000 }).catch(() => {});
  const first = await page.screenshot({ type: "jpeg", quality: 85, clip: { x: 0, y: 0, ...VIEWPORT }, encoding: "base64" });
  await page.evaluate(scrollToBottom, MAX_PAGE_HEIGHT);
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5_000 }).catch(() => {});

  const data = await page.evaluate(extractPage);
  const { width, height, ...rest } = data;
  if (!opts.captureBlocked && looksBlocked(data)) {
    return { kind: "unreadable", reason: "blocked" };
  }
  const pageHeight = Math.min(height, MAX_PAGE_HEIGHT);

  // Tiles: scaled-down shots of the page below the first screen.
  await page.setViewport({ ...VIEWPORT, deviceScaleFactor: 0.5 });
  const tiles: string[] = [];
  for (let y = VIEWPORT.height; y < pageHeight && tiles.length < MAX_TILES; y += TILE_HEIGHT) {
    tiles.push(
      await page.screenshot({
        type: "jpeg",
        quality: 55,
        clip: { x: 0, y, width: VIEWPORT.width, height: Math.min(TILE_HEIGHT, pageHeight - y) },
        captureBeyondViewport: true,
        encoding: "base64",
      }),
    );
  }

  return {
    kind: "rendered",
    page: { url, ...rest, page: { width, height: pageHeight }, screenshots: { first, tiles } },
  };
}
