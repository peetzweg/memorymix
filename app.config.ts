/**
 * What the app is called and how it looks before anything loads: the page title, the manifest, the Home
 * Screen name and the link preview follow from here. (After opencostsplit/app.config.ts.)
 */
export const APP_NAME = "Memory Mix";
export const APP_DESCRIPTION = "A few photos and short videos from each friend, made into a slideshow you watch together. It ends on the date you pick.";
/** The one line that says what it is: the landing page's headline and the link preview's. */
export const APP_TAGLINE = "A few photos each, watched together.";
/**
 * Which of the candidates in assets/icons/ (compared in docs/mockups/icons.html) is the app icon. Change it, then
 * run `pnpm exec tsx scripts/icons.ts && pnpm exec tsx scripts/og.ts` to make every size and the link preview.
 */
export const APP_ICON: `i${number}` = "i17";
/**
 * Where the app lives, for the absolute addresses a link preview needs (og:url, og:image). The domain isn't
 * decided yet: empty, the preview tags use paths relative to wherever the app is served.
 */
export const SITE_URL = "";
export const OG_IMAGE = {
  file: "/og.jpg",
  width: 1200,
  height: 630,
  type: "image/jpeg",
  alt: "The words A few photos each, watched together, over a ring of eight colours that mix where they overlap",
} as const;
/** True white, light only: the page background in both schemes (browser toolbars and the launch screen take it too). */
export const THEME = { light: "#ffffff", dark: "#ffffff" };
/**
 * "Put it on the TV": a TV opens /tv and shows a code, a phone in the mix types it (or scans it, /pair) and becomes
 * the show's remote. On hold, to come back later: off, the app offers none of it (the word on the mix screen, the
 * remote, the TV in the story) and the show plays on the phone that starts it, which people mirror to a TV or play on a
 * laptop. The /tv and /pair pages and the Worker's part (worker/pair.ts) stay, so turning this on brings it all back.
 */
export const PUT_ON_TV = false;
