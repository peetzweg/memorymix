/**
 * Every app icon from the one source, the candidate APP_ICON (app.config.ts) names in assets/icons/, into
 * public/icons/. It is also copied to assets/icon.svg, the README's picture.
 * After opencostsplit/scripts/icons.ts, trimmed to one icon and no launch screens.
 *
 * The source is full bleed and keeps its marks inside the middle 80 %, so the same drawing is the maskable
 * icon too (handbook design/icons.md): Android cuts its own shape out of it, iOS its own squircle.
 *
 *   pnpm exec tsx scripts/icons.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { APP_ICON } from "../app.config";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "icons");
mkdirSync(OUT, { recursive: true });
const svg = readFileSync(join(ROOT, "assets", "icons", `${APP_ICON}.svg`));
writeFileSync(join(ROOT, "assets", "icon.svg"), svg);
console.log(`assets/icon.svg (${APP_ICON})`);

const SIZES: [file: string, size: number][] = [
  ["icon-192.png", 192],
  ["icon-512.png", 512],
  ["maskable-512.png", 512],
  // iOS: opaque, no alpha, 180 px.
  ["apple-touch-icon.png", 180],
  ["favicon-64.png", 64],
  // A browser tab at 16 px takes this one (drawn from the drawing at 32, not shrunk from 64 in the tab).
  ["favicon-32.png", 32],
];

for (const [file, size] of SIZES) {
  await sharp(svg, { density: 300 }).resize(size, size, { kernel: "lanczos3" }).flatten({ background: "#ffffff" }).png().toFile(join(OUT, file));
  console.log(`public/icons/${file}`);
}
