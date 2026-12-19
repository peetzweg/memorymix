/**
 * What Memory Mix costs, in the Donate section (index.html, `%COSTS%`, written in by vite.config.ts). Change it
 * here when it changes: when the app gets its own domain, or moves to Cloudflare's paid plan
 * (docs/cloudflare-free-plan.md has the free plan's limits and which one it meets first).
 *
 * Today, 2026-12-14: the page and the app run on Cloudflare's Workers Free plan, at pages.dev addresses, so in money
 * it costs nothing. The domain is Open Cost Split's figure for its own; $5 a month is Workers Paid's price.
 */
export const COSTS = {
  /** What it costs today, and the lead-in to the list. */
  now: "It is free. For now it runs on Cloudflare’s free plan, so it costs nothing to keep online. Later it will need:",
  /** What it will cost: the amount, then what for. */
  later: [
    ["About $15 a year", "for its own web address, instead of the free one it uses now."],
    ["$5 a month", "for Cloudflare’s paid plan, once more people use it."],
  ],
} as const satisfies { now: string; later: readonly (readonly [amount: string, forWhat: string])[] };
