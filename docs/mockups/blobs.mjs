// Flat hand-cut splots as CSS polygons (percent points, so they scale with the element).
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function blob(seed, wobble = 1) {
  const r = rng(seed), terms = [];
  for (let k = 2; k <= 5; k++) terms.push([k, (0.016 + r() * 0.05) * wobble / (k * 0.5), r() * Math.PI * 2]);
  const rough = [[11, 0.004, r() * 6.28], [17, 0.003, r() * 6.28], [23, 0.0025, r() * 6.28]];
  const pts = [], n = 120;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    let rad = 1;
    for (const [k, a, p] of [...terms, ...rough]) rad += a * Math.sin(k * t + p);
    pts.push([Math.cos(t) * rad, Math.sin(t) * rad]);
  }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return "polygon(" + pts.map(([x, y]) => `${(((x - x0) / (x1 - x0)) * 100).toFixed(1)}% ${(((y - y0) / (y1 - y0)) * 100).toFixed(1)}%`).join(",") + ")";
}
const seeds = [7, 21, 58, 93, 140];
console.log(seeds.map((s, i) => `  --blob${i + 1}: ${blob(s, 1.5)};`).join("\n"));
