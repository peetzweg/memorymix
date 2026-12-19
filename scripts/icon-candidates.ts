/**
 * The app icon candidates, assets/icons/i1.svg to i24.svg, drawn from the app's own splots (src/app/splot.ts),
 * so the icon is cut the way a person is. The ring, the pinwheel and terrazzo live in src/brand/marks.ts, which the
 * landing page and the link preview draw from too. Compared side by side in docs/mockups/icons.html; which one is the icon
 * is APP_ICON in app.config.ts, and scripts/icons.ts makes every size from it.
 *
 * Every candidate is full bleed on true white (the system cuts its own squircle or circle) and keeps what matters
 * inside the maskable safe zone, the circle in the middle 80 %.
 *
 *   pnpm exec tsx scripts/icon-candidates.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALL, C, INK, MIX, pinwheel, ring, splot, terrazzo, tile } from "../src/brand/marks";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets", "icons");
mkdirSync(OUT, { recursive: true });

const svg = (title: string, body: string, ground = "#FFFFFF") => `<!-- Memory Mix app icon candidate: ${title}. Made by scripts/icon-candidates.ts; edit there, not here. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <rect width="1024" height="1024" fill="${ground}"/>
  ${body}
</svg>
`;

/**
 * Cooper inside an icon. A picture loaded with <img> cannot use the page's fonts, so the font travels inside the
 * file. Good for comparing in a browser; scripts/icons.ts (sharp) cannot read it, so if a lettered icon is chosen
 * the letter has to become an outline first.
 */
const cooper = () => `<style>@font-face{font-family:"Icon Cooper";font-weight:600;src:url(data:font/woff2;base64,${readFileSync(join(ROOT, "src", "styles", "fonts", "Cooper-SemiBold.woff2")).toString("base64")}) format("woff2")}</style>`;

/** A ring of real splots, each with its own size and a place a little off the circle: `spec` is [degrees off, distance, width] per person. */
function looseRing(spec: readonly (readonly [number, number, number])[], attrs = "") {
  return spec
    .map(([off, d, w], i) => {
      const a = ((-90 + i * 45 + off) * Math.PI) / 180;
      return splot(`icon-loose-${i}`, Math.round(512 + d * Math.cos(a)), Math.round(512 + d * Math.sin(a)), w, ALL[i]!, { rot: i * 67, attrs });
    })
    .join("\n  ");
}

const candidates: Record<string, string> = {
  // I1: the main action itself, the ink splot, and nothing else.
  i1: svg("the ink splot", splot("icon-ink", 512, 512, 640, INK, { rot: -8 })),

  // I2: everyone in front of the TV: a wide ink splot for the screen, three people's splots in front of it.
  i2: svg(
    "watching together",
    [
      splot("icon-screen", 512, 430, 720, INK, { h: 480, rot: -3 }),
      // Each person is cut out of the screen by a white edge, so the three never touch or overlap.
      ...([
        ["icon-a", 318, 668, 176, C.teal, 20],
        ["icon-b", 512, 684, 186, C.yellow, -30],
        ["icon-c", 704, 664, 170, C.red, 70],
      ] as const).flatMap(([seed, x, y, w, fill, rot]) => [splot(seed, x, y, w + 44, "#FFFFFF", { rot }), splot(seed, x, y, w, fill, { rot })]),
    ].join("\n  "),
  ),

  // I3: a picture cut to a person's splot, with their colour as the rim (the show's opening, R2a).
  i3: svg(
    "a picture in a splot",
    `<defs><clipPath id="cut">${splot("icon-pic", 512, 512, 600, "#000")}</clipPath></defs>
  ${splot("icon-pic", 512, 512, 668, C.red, { rot: 38 })}
  <g clip-path="url(#cut)">
    <rect x="200" y="200" width="624" height="624" fill="${C.blue}"/>
    ${splot("icon-sun", 628, 410, 150, C.yellow)}
    <path d="M180 660 C 300 560, 420 560, 540 640 C 640 700, 740 600, 860 610 L 860 860 L 180 860 Z" fill="${C.green}"/>
  </g>`,
  ),

  // I4: people arriving from the edges, the moment before they gather: big splots cut off by the icon's edge.
  i4: svg(
    "arriving",
    [
      splot("icon-arrive-1", 130, 170, 580, C.red, { rot: 10 }),
      splot("icon-arrive-2", 1010, 540, 460, C.yellow, { rot: -20 }),
      splot("icon-arrive-3", 400, 1040, 520, C.blue, { rot: 40 }),
    ].join("\n  "),
  ),

  // ---- A wider range (the owner: "None of these are like spot on what i like. Can we do more ideas? Wider range maybe?") ----

  // I5: a family. Three people of three sizes, standing next to each other, not touching.
  i5: svg(
    "a family",
    [splot("icon-fam-1", 292, 520, 330, C.red, { rot: 12 }), splot("icon-fam-2", 606, 566, 244, C.yellow, { rot: -24 }), splot("icon-fam-3", 826, 606, 166, C.blue, { rot: 50 })].join("\n  "),
  ),

  // I6: the letter. Cooper's m, white, in one red splot. Depends on the name staying.
  i6: svg(
    "the letter",
    `${cooper()}
  ${splot("icon-letter", 512, 512, 760, C.red, { rot: -6 })}
  <text x="512" y="664" font-family="Icon Cooper" font-weight="600" font-size="600" text-anchor="middle" fill="#FFFFFF">m</text>`,
  ),

  // I7: the TV in a dark room. A bright hand-cut screen, three people in front of it. Dark all the way to the edge.
  i7: svg(
    "the TV",
    [
      tile("icon-tv", 512, 410, 640, "#FFFFFF", { h: 420, rot: -2 }),
      splot("icon-tv-a", 318, 772, 164, C.red, { rot: 20 }),
      splot("icon-tv-b", 512, 790, 176, C.yellow, { rot: -30 }),
      splot("icon-tv-c", 706, 770, 158, C.blue, { rot: 70 }),
    ].join("\n  "),
    INK,
  ),

  // I8: a few photos. Three hand-cut prints in a loose pile, each with a white edge so they stay three.
  i8: svg(
    "a few photos",
    ([
      ["icon-print-1", 404, 548, 430, C.blue, -15],
      ["icon-print-2", 548, 470, 430, C.yellow, 5],
      ["icon-print-3", 600, 588, 430, C.red, 17],
    ] as const)
      .flatMap(([seed, x, y, w, fill, rot]) => [tile(seed, x, y, w + 52, "#FFFFFF", { rot }), tile(seed, x, y, w, fill, { rot })])
      .join("\n  "),
  ),

  // I9: one colour. Red to the edge, one white splot: I1 turned inside out, and a field of colour like most icons.
  i9: svg("one colour", splot("icon-ink", 512, 512, 600, "#FFFFFF", { rot: -8 }), C.red),

  // I10: everyone. All eight colours, small, scattered like confetti: the mix.
  i10: svg(
    "everyone",
    ([
      ["icon-all-1", 300, 300, 190, C.red, 10],
      ["icon-all-2", 560, 250, 150, C.yellow, -20],
      ["icon-all-3", 770, 380, 170, C.blue, 40],
      ["icon-all-4", 440, 480, 130, C.pink, 80],
      ["icon-all-5", 250, 560, 150, C.teal, -50],
      ["icon-all-6", 640, 590, 200, C.green, 25],
      ["icon-all-7", 400, 760, 170, C.orange, -10],
      ["icon-all-8", 780, 740, 130, C.plum, 60],
    ] as const)
      .map(([seed, x, y, w, fill, rot]) => splot(seed, x, y, w, fill, { rot }))
      .join("\n  "),
  ),

  // I11: play. The show, as the sign everyone knows for it, cut by hand into a yellow splot.
  i11: svg(
    "play",
    `${splot("icon-play", 512, 512, 740, C.yellow, { rot: 14 })}
  <path d="M438 318 Q406 300 404 338 L398 684 Q398 724 434 704 L716 546 Q750 524 718 500 Z" fill="${INK}"/>`,
  ),

  // I12: a little world. A flat scene like the game the look comes from: a hill, a sun, two people out for the day.
  i12: svg(
    "a little world",
    [
      splot("icon-sun", 742, 286, 220, C.yellow, { rot: 10 }),
      splot("icon-hill-2", 900, 1010, 980, C.teal, { h: 640, rot: 8 }),
      splot("icon-hill-1", 400, 1060, 1260, C.green, { h: 800, rot: -4 }),
      splot("icon-walk-1", 330, 618, 118, C.red, { rot: 20 }),
      splot("icon-walk-2", 466, 640, 84, C.pink, { rot: -40 }),
    ].join("\n  "),
    C.blue,
  ),

  // ---- The owner's idea: "use all the colors we have and mimic the apple photos icon but with our blobs" ----

  // I13: eight petals, one per colour, each a splot, standing apart around an open middle.
  i13: svg("eight petals, apart", ring(270, 150, 270)),

  // I14: the same petals grown until neighbours meet; where two meet, their colours mix.
  i14: svg("eight petals, mixing", ring(250, 214, 310, 'style="mix-blend-mode:multiply"')),

  // I15: not petals but people: eight round splots in a circle, close together, the way they would sit around a table.
  i15: svg("eight in a circle", ring(276, 198, 198)),

  // I16: the petals as cut paper: they overlap, each tucked under the next all the way round, flat, a white edge between them.
  i16: svg("eight petals, cut paper", pinwheel(244, 226, 316, 34)),

  // ---- The owner: "more like a version of I15 like the real blobs and more overlap like in I14 and I16", and I10 "looks almost a bit like terrazzo" ----

  // I17: I15's round splots, grown until neighbours overlap; where two meet their colours mix (I14).
  i17: svg("a ring of splots, mixing", ring(250, 262, 262, MIX)),

  // I18: the same ring as cut paper (I16): each splot tucked under the next, a white edge between them.
  i18: svg("a ring of splots, cut paper", pinwheel(250, 256, 256, 34)),

  // I19: the same, with no edge at all: eight flat colours lying on each other.
  i19: svg("a ring of splots, flat", pinwheel(250, 262, 262, 0)),

  // I20: a loose ring: everyone a different size and a little out of place, as people are. Mixing where they meet.
  i20: svg(
    "a loose ring",
    looseRing([[4, 236, 300], [-5, 268, 214], [6, 250, 262], [-3, 276, 196], [5, 240, 288], [-6, 266, 222], [3, 252, 268], [-4, 270, 204]], MIX),
  ),

  // I21: a rosette: the cut-paper ring pulled tight until the middle closes.
  i21: svg("a rosette", pinwheel(176, 300, 300, 30)),

  // I22: terrazzo, edge to edge: big chips, small chips and specks of all eight colours, cut off by the icon's edge.
  i22: svg("terrazzo", terrazzo(7, [[5, 230, 300], [9, 130, 190], [16, 60, 100], [16, 26, 44]], 26, -70, 1094)),

  // I23: terrazzo that mixes: fewer, bigger chips that overlap, their colours mixing where they do.
  i23: svg("terrazzo, mixing", `${terrazzo(19, [[9, 290, 400]], -120, 90, 934, MIX)}\n  ${terrazzo(23, [[9, 34, 70]], 30, 60, 964)}`),

  // I24: terrazzo in the ink splot: the app's main button, sprinkled with everyone's colours.
  i24: svg(
    "terrazzo in ink",
    `<defs><clipPath id="in">${splot("icon-ink", 512, 512, 760, "#000", { rot: -8 })}</clipPath></defs>
  ${splot("icon-ink", 512, 512, 760, INK, { rot: -8 })}
  <g clip-path="url(#in)">
  ${terrazzo(11, [[4, 170, 220], [9, 90, 130], [16, 36, 62]], 22, 110, 914)}
  </g>`,
  ),
};

for (const [name, body] of Object.entries(candidates)) {
  writeFileSync(join(OUT, `${name}.svg`), body);
  console.log(`assets/icons/${name}.svg`);
}
