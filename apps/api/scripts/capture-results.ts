// Usage: node --experimental-strip-types scripts/capture-results.ts <page-url> <out.png> [app-url]
// Drives the live app in local Chrome: submits the URL, waits for the Results screen, saves a full-page screenshot.
import puppeteer from "puppeteer-core";

const [target, out, app = "https://landing-page-analyzer.soekabahasamail.workers.dev"] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  headless: true,
  defaultViewport: { width: 1280, height: 900 },
});
try {
  const page = await browser.newPage();
  await page.goto(app, { waitUntil: "networkidle0" });
  await page.type("#url", target);
  await page.click("button[type=submit]");
  await page.waitForSelector(".analyzing", { timeout: 10_000 }).catch(() => {});
  // Results = the analyzing screen is gone, or an error is shown.
  await page.waitForFunction(() => !document.querySelector(".analyzing") || document.querySelector(".analyzing-kicker")?.textContent === "Stopped", { timeout: 150_000 });
  await new Promise((r) => setTimeout(r, 2500));
  console.log("body text:", (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").slice(0, 400));
  await page.screenshot({ path: out, fullPage: true });
} finally {
  await browser.close();
}
