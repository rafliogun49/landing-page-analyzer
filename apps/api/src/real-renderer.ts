import puppeteer from "@cloudflare/puppeteer";
import type { PageRenderer, RenderResult } from "./deps";
import { renderPage, type PageLike } from "./render-page";

const MAX_RETRY_WAIT_MS = 20_000;

function isRateLimit(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|rate limit|too many/i.test(msg);
}

/** Cloudflare Browser Rendering (ADR 0001). A fresh browser per render, always closed. */
export function cloudflareRenderer(binding: Fetcher): PageRenderer {
  return {
    async render(url): Promise<RenderResult> {
      let browser: Awaited<ReturnType<typeof puppeteer.launch>>;
      try {
        const limits = await puppeteer.limits(binding);
        if (limits.allowedBrowserAcquisitions === 0) {
          return { kind: "rate_limited", retryAfterMs: Math.min(limits.timeUntilNextAllowedBrowserAcquisition, MAX_RETRY_WAIT_MS) };
        }
        browser = await puppeteer.launch(binding);
      } catch (err) {
        if (isRateLimit(err)) return { kind: "rate_limited" };
        throw err;
      }
      try {
        const page = await browser.newPage();
        return await renderPage(page as unknown as PageLike, url);
      } finally {
        await browser.close().catch(() => {});
      }
    },
  };
}
