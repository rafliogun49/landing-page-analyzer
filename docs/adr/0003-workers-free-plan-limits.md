# Stay on the Workers Free plan and handle Browser Rendering limits

This app is a job-application demo, so we expect very little traffic. It therefore runs on the Workers Free plan rather than Paid at $5 a month. On Free, Browser Rendering allows 10 browser-minutes per day, 3 browsers at once, and only one new browser every 20 seconds. Two Analyses started close together can therefore get a 429. The app handles this with a friendly "busy, retrying" message and one automatic retry. Before blaming the code for a 429, check these plan limits; upgrading to Paid removes them.

## Considered Options

- **Reuse one warm browser, plus per-IP and daily caps**: dropped as more machinery than this traffic needs.
