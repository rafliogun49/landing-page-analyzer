# Render pages with headless Chrome, not plain fetch

Pages are loaded with Cloudflare Browser Rendering. The renderer waits until the page has fully rendered and scrolls all the way to the footer, so lazy-loaded sections are included. Plain `fetch` of the HTML is faster and cheaper, but it misses JavaScript-rendered content (React, Framer and some Wix sites). The analyzer would then wrongly mark those pages **Unreadable** or judge only half the page. Don't swap in `fetch` "for speed" without solving that first.
