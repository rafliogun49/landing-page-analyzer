// Usage: node --experimental-strip-types scripts/capture-fixture.ts <url> test/fixtures/<name>.json
// Runs the same renderPage() the Worker uses, against local Chrome, and writes the Rendered Page as a fixture.
import { writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import { renderPage, type PageLike } from "../src/render-page.ts";

const [url, out] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
});
try {
  const page = await browser.newPage();
  const result = await renderPage(page as unknown as PageLike, url, { captureBlocked: process.env.CAPTURE_BLOCKED === "1" });
  if (result.kind === "unreadable") console.log("unreadable:", result.reason);
  else {
    // Keep fixtures small: the first screenshot is kept, tiles are trimmed to one.
    result.page.screenshots.tiles = result.page.screenshots.tiles.slice(0, 1);
    writeFileSync(out, JSON.stringify(result.page, null, 1));
    console.log("wrote", out, result.page.textBlocks.length, "blocks", result.page.page);
  }
} finally {
  await browser.close();
}
