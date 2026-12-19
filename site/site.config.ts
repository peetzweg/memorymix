/**
 * Everything about the landing page that isn't words. After opencostsplit/site/site.config.ts.
 */
export const SITE = {
  /**
   * The app. Every "Start a mix" goes here. The domain isn't decided yet: `/` until it is (an open question),
   * which is only right if the page and the app are served from the same place. Until then `APP_URL=https://…`
   * in the environment points the buttons at an app that runs somewhere else, such as the test deployment.
   */
  APP_URL: process.env.APP_URL || "/",
  /**
   * Where this page itself lives, for the link preview (og:url, og:image), which some apps only read as full
   * addresses. Empty: relative paths. `pages/deploy.sh` sets it, and APP_URL, for memorymix.pages.dev.
   */
  URL: process.env.SITE_URL || "",
  /** The sister app, by the same person. */
  ocs: "https://opencostsplit.app",
  /**
   * Where donations go: the Donate section's button and the footer. The same page as Open Cost Split's `SITE.kofi`.
   * A plain link: no Ko-fi widget or script. Ko-fi's own marks are drawn inline (src/kofi/marks.ts).
   */
  kofi: "https://ko-fi.com/peetzweg",
} as const;
