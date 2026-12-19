import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Photo } from "../core/mix";
import { cleanName, crc32, dayOf, fetchOne, memorySink, planSave, ShareBatches, withTakenAt, writeZip, zipName, ZipWriter, type GetFile } from "./save";

const photo = (id: string, by: string, over: Partial<Photo> = {}): Photo => ({ id, by, w: 10, h: 10, addedAt: 1_700_000_000_000, ...over });
const day = (s: string) => new Date(`${s}T12:00:00`).getTime();

/** Bytes for a photo: its id over and over, so every file is different and checkable. */
const bytesOf = (id: string, size = 1000) => new TextEncoder().encode(id.repeat(Math.ceil(size / id.length)).slice(0, size));
const fakeGet =
  (sizes: Record<string, number> = {}): GetFile =>
  async (item) =>
    new Blob([bytesOf(item.photo.id, sizes[item.photo.id])], { type: item.file === "clip" ? (item.photo.clip?.type ?? "video/mp4") : "image/jpeg" });

const unzip = (...args: string[]) => execFileSync("unzip", args, { encoding: "utf8" });
/** The names in a zip as a reader that honours the UTF-8 flag sees them (macOS's own unzip prints "?" for an emoji). */
const namesIn = (file: string) => JSON.parse(execFileSync("python3", ["-I", "-c", "import sys, json, zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))", file], { encoding: "utf8" })) as string[];
const tmp = () => mkdtempSync(join(tmpdir(), "save-test-"));

test("crc32 is zip's CRC-32", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
  // In pieces, the same as at once.
  const all = new TextEncoder().encode("hello, world");
  assert.equal(crc32(all.subarray(5), crc32(all.subarray(0, 5))), crc32(all));
});

test("cleanName: whatever a person typed becomes a name every file system takes", () => {
  assert.equal(cleanName("AC/DC: live?"), "AC-DC live");
  assert.equal(cleanName("Breakfast 10:30"), "Breakfast 10-30");
  assert.equal(cleanName('a\\b|c*d"e<f>g'), "a-b-cdefg");
  assert.equal(cleanName("  ..hidden. "), "hidden");
  assert.equal(cleanName("line\nbreak\ttab"), "line break tab");
  assert.equal(cleanName("con"), "con_");
  assert.equal(cleanName("LPT1.txt"), "LPT1.txt_");
  assert.equal(cleanName("Connie"), "Connie");
  assert.equal(cleanName("///", 50, "Someone"), "---");
  assert.equal(cleanName("   ", 50, "Someone"), "Someone");
  assert.equal(cleanName("😀 Party 🎉"), "😀 Party 🎉");
  // Cut by bytes, between letters: a family emoji (25 bytes) is kept whole or dropped whole, never split.
  const family = "👨‍👩‍👧‍👦";
  assert.equal(cleanName(`ab${family}`, 10), "ab");
  assert.equal(cleanName(`ab${family}`, 27), `ab${family}`);
  const long = cleanName("Sunset from the Miradouro da Senhora do Monte after the longest uphill walk ever ".repeat(3), 100);
  assert.ok(new TextEncoder().encode(long).length <= 100);
  assert.ok(!/[\s.-]$/.test(long));
  // Decomposed and composed accents are the same name.
  assert.equal(cleanName("Kraków".normalize("NFD")), "Kraków".normalize("NFC"));
});

test("planSave: by person, in the order taken, numbered, dated, titled", () => {
  const photos = [
    photo("b1", "ben", { takenAt: day("2026-07-20"), title: "Pastel de nata" }),
    photo("a2", "anna", { takenAt: day("2026-07-14"), title: "Sunset" }),
    photo("a1", "anna", { takenAt: day("2026-07-02") }),
    photo("a3", "anna", { title: "No date" }),
    photo("a4", "anna", { takenAt: day("2026-07-14"), title: "Sunset", clip: { secs: 5, type: "video/quicktime" } }),
    photo("x1", "gone", { title: "From someone who left" }),
  ];
  const plan = planSave("Lisbon 2026", photos, [
    { id: "anna", name: "Anna" },
    { id: "ben", name: "Ben / B." },
  ]);
  assert.equal(plan.root, "Lisbon 2026");
  const names = plan.items.map((i) => `${i.folder}/${i.base}`);
  // Without a date, a photo sorts by when it was added (inShowOrder), which here is before July 2026's.
  assert.deepEqual(names, ["Anna/01 No date", "Anna/02 2026-07-02", "Anna/03 2026-07-14 Sunset", "Anna/04 2026-07-14 Sunset", "Ben - B/01 2026-07-20 Pastel de nata", "Someone/01 From someone who left"]);
  assert.deepEqual(
    plan.items.map((i) => i.file),
    ["full", "full", "full", "clip", "full", "full"],
  );
  assert.equal(plan.items[0]!.date, 1_700_000_000_000);
  assert.equal(plan.items[1]!.date, day("2026-07-02"));
  assert.equal(dayOf(day("2026-07-02")), "2026-07-02");
});

test("planSave: two people with one name, a few chosen, keep their numbers", () => {
  const photos = [photo("p1", "a1", { takenAt: 1 }), photo("p2", "a1", { takenAt: 2 }), photo("p3", "a2", { takenAt: 3 }), photo("p4", "b", { takenAt: 4 })];
  const people = [
    { id: "a1", name: "Anna" },
    { id: "a2", name: "anna" },
    { id: "b", name: "Ben" },
  ];
  assert.deepEqual(
    planSave("x", photos, people).items.map((i) => `${i.folder}/${i.base}`),
    ["Anna/01 1970-01-01", "Anna/02 1970-01-01", "anna 2/01 1970-01-01", "Ben/01 1970-01-01"].map((s) => s.replaceAll("1970-01-01", dayOf(1))),
  );
  const some = planSave("x", photos, people, new Set(["p2", "p4"]));
  assert.deepEqual(
    some.items.map((i) => `${i.folder}/${i.base.slice(0, 2)}`),
    ["Anna/02", "Ben/01"],
  );
  assert.equal(planSave("", [], people).root, "Memory Mix");
  assert.equal(planSave("x", photos, people, new Set()).items.length, 0);
});

/** Run the zip into memory and onto disk; return the paths of the zip files. */
async function zipToDisk(items: Photo[], people: { id: string; name: string }[], opts: { maxBytes?: number; limit?: number; sizes?: Record<string, number>; get?: GetFile } = {}) {
  const dir = tmp();
  const plan = planSave("Lisbon 2026", items, people);
  const blobs: Blob[] = [];
  const result = await writeZip(plan, opts.get ?? fakeGet(opts.sizes), memorySink((i, blob) => (blobs[i - 1] = blob)), { signal: new AbortController().signal, maxBytes: opts.maxBytes, limit: opts.limit, waits: [0, 0] });
  const files = await Promise.all(
    blobs.map(async (b, i) => {
      const file = join(dir, zipName(plan.root, i + 1, blobs.length));
      writeFileSync(file, new Uint8Array(await b.arrayBuffer()));
      return file;
    }),
  );
  return { plan, result, files, dir };
}

const PEOPLE = [
  { id: "anna", name: "Anna 😀" },
  { id: "ben", name: "Ben" },
  { id: "cleo", name: "Cleo" },
];
const MIX = [
  photo("p1", "anna", { takenAt: day("2026-07-14"), title: "Sunset / Miradouro" }),
  photo("p2", "anna", { takenAt: day("2026-07-14"), title: "Sunset / Miradouro" }),
  photo("v1", "anna", { takenAt: day("2026-07-15"), clip: { secs: 3, type: "video/webm" } }),
  photo("p3", "ben"),
  photo("p4", "cleo", { title: "x".repeat(80) }),
];

test("writeZip: a zip any unzip opens, a folder per person, the bytes as fetched, dated as taken", async () => {
  const { result, files } = await zipToDisk(MIX, PEOPLE, { sizes: { v1: 300_000 } });
  assert.equal(files.length, 1);
  assert.deepEqual({ saved: result.saved, missed: result.missed.length, parts: result.parts }, { saved: 5, missed: 0, parts: 1 });
  assert.match(unzip("-t", files[0]!), /No errors detected/);
  const listed = namesIn(files[0]!);
  assert.deepEqual(listed, [
    "Lisbon 2026/Anna 😀/01 2026-07-14 Sunset - Miradouro.jpg",
    "Lisbon 2026/Anna 😀/02 2026-07-14 Sunset - Miradouro.jpg",
    "Lisbon 2026/Anna 😀/03 2026-07-15.webm",
    "Lisbon 2026/Ben/01.jpg",
    `Lisbon 2026/Cleo/01 ${"x".repeat(80)}.jpg`,
  ]);
  for (const [name, id] of [[listed[0]!, "p1"], [listed[2]!, "v1"]] as const) {
    const out = execFileSync("python3", ["-I", "-c", "import sys; from zipfile import ZipFile; sys.stdout.buffer.write(ZipFile(sys.argv[1]).read(sys.argv[2]))", files[0]!, name]);
    assert.deepEqual(new Uint8Array(out), bytesOf(id, id === "v1" ? 300_000 : 1000));
  }
  // The date is the day it was taken (the DOS fields, local time).
  assert.match(unzip("-l", files[0]!), /07-14-2026 12:00 +Lisbon 2026\/Anna .+\/01 2026-07-14/);
});

test("writeZip: cut into parts when asked, each a whole zip", async () => {
  const { result, files } = await zipToDisk(MIX, PEOPLE, { maxBytes: 2500 });
  assert.ok(result.parts > 1);
  assert.equal(files.length, result.parts);
  assert.match(files[1]!, /Lisbon 2026, part 2\.zip$/);
  const all = files.flatMap((f) => (assert.match(unzip("-t", f), /No errors detected/), unzip("-Z1", f).trim().split("\n")));
  assert.equal(all.length, 5);
});

test("writeZip: past the 32-bit limit, ZIP64 records, and unzip still reads it", async () => {
  // The limit lowered to 1500 bytes, so the later files' offsets and the directory go into ZIP64 fields.
  const { files } = await zipToDisk(MIX, PEOPLE, { limit: 1500 });
  const test = unzip("-t", files[0]!);
  assert.match(test, /No errors detected/);
  assert.equal(unzip("-Z1", files[0]!).trim().split("\n").length, 5);
  assert.equal(namesIn(files[0]!).length, 5);
  // The ZIP64 end record and its locator are there.
  const raw = readFileSync(files[0]!);
  assert.ok(raw.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])) && raw.includes(Buffer.from([0x50, 0x4b, 0x06, 0x07])));
  const out = execFileSync("unzip", ["-p", files[0]!, "Lisbon 2026/Cleo/*"]);
  assert.deepEqual(new Uint8Array(out), bytesOf("p4"));
});

test("writeZip: a file that won't come is left out and named; a dropped connection is tried again", async () => {
  const tries = new Map<string, number>();
  const get: GetFile = async (item, signal) => {
    const n = (tries.get(item.photo.id) ?? 0) + 1;
    tries.set(item.photo.id, n);
    if (item.photo.id === "p3") throw Object.assign(new Error("gone"), { status: 404 });
    if (item.photo.id === "p4" && n < 3) throw Object.assign(new Error("offline"), { status: 0 });
    return fakeGet()(item, signal);
  };
  const { result, files } = await zipToDisk(MIX, PEOPLE, { get });
  assert.deepEqual(
    result.missed.map((i) => i.photo.id),
    ["p3"],
  );
  assert.equal(tries.get("p3"), 1);
  assert.equal(tries.get("p4"), 3);
  assert.equal(result.saved, 4);
  assert.match(unzip("-t", files[0]!), /No errors detected/);
});

test("writeZip: stopping ends it with the stop, and nothing more is fetched", async () => {
  const stop = new AbortController();
  const asked: string[] = [];
  const get: GetFile = async (item, signal) => {
    asked.push(item.photo.id);
    if (asked.length === 2) stop.abort(new DOMException("Stopped", "AbortError"));
    return fakeGet()(item, signal);
  };
  const plan = planSave("x", MIX, PEOPLE);
  await assert.rejects(writeZip(plan, get, memorySink(() => undefined), { signal: stop.signal, ahead: 1 }), { name: "AbortError" });
  assert.ok(asked.length <= 3);
});

test("ZipWriter: the same path twice gets a number before the extension", async () => {
  const parts: Uint8Array[] = [];
  const zip = new ZipWriter((p) => void parts.push(p as Uint8Array));
  const data = new Uint8Array([1, 2, 3]);
  await zip.add("a/b.jpg", data, crc32(data), 0);
  await zip.add("a/B.jpg", data, crc32(data), 0);
  await zip.finish();
  const file = join(tmp(), "t.zip");
  writeFileSync(file, Buffer.concat(parts));
  assert.deepEqual(unzip("-Z1", file).trim().split("\n"), ["a/b.jpg", "a/B 2.jpg"]);
});

test("ShareBatches: ten at a time, under the byte limit, unshareable ones set aside", async () => {
  const many = Array.from({ length: 23 }, (_, i) => photo(`p${String(i).padStart(2, "0")}`, "anna", { takenAt: i + 1 }));
  many[4] = { ...many[4]!, clip: { secs: 3, type: "video/quicktime" } };
  const plan = planSave("x", many, [{ id: "anna", name: "Anna" }]);
  const sizes: Record<string, number> = { p15: 40 };
  const batches = new ShareBatches(plan.items, fakeGet(sizes), (files) => files[0]!.type !== "video/quicktime", 10, 5000, [0]);
  const got: { from: number; to: number; n: number; names: string[] }[] = [];
  for (let b; (b = await batches.next(new AbortController().signal)); ) got.push({ from: b.from, to: b.to, n: b.files.length, names: b.files.map((f) => f.name) });
  // 1000 bytes each and at most 5000 a batch: five a batch, the .mov left out.
  assert.deepEqual(
    got.map((g) => [g.from, g.to, g.n]),
    [
      [1, 6, 5],
      [7, 11, 5],
      [12, 16, 5],
      [17, 21, 5],
      [22, 23, 2],
    ],
  );
  assert.equal(got[0]!.names[0], "Anna 01 1970-01-01.jpg".replace("1970-01-01", dayOf(1)));
  assert.deepEqual(
    batches.unshareable.map((u) => u.item.photo.id),
    ["p04"],
  );
  assert.equal(batches.done, 23);
});

test("a saved JPEG gets back the date it was taken, every other byte as it was", async () => {
  const sharp = (await import("sharp")).default;
  // Like a photo redrawn on a canvas: a JFIF JPEG with no EXIF.
  const jpeg = new Uint8Array(await sharp({ create: { width: 64, height: 48, channels: 3, background: "#c84" } }).jpeg({ quality: 80 }).toBuffer());
  const taken = new Date(2026, 6, 14, 18, 5, 9).getTime();
  const out = new Uint8Array(await (await withTakenAt(new Blob([jpeg], { type: "image/jpeg" }), taken)).arrayBuffer());
  const dir = tmp();
  writeFileSync(join(dir, "in.jpg"), jpeg);
  writeFileSync(join(dir, "out.jpg"), out);
  const tags = JSON.parse(execFileSync("exiftool", ["-j", "-DateTimeOriginal", "-CreateDate", "-ModifyDate", "-OffsetTimeOriginal", "-warning", "-error", join(dir, "out.jpg")], { encoding: "utf8" }))[0];
  assert.equal(tags.DateTimeOriginal, "2026:07:14 18:05:09");
  assert.equal(tags.CreateDate, "2026:07:14 18:05:09");
  assert.equal(tags.ModifyDate, "2026:07:14 18:05:09");
  assert.match(tags.OffsetTimeOriginal, /^[+-]\d\d:\d\d$/);
  assert.equal(tags.Warning, undefined);
  assert.equal(tags.Error, undefined);
  // Only the block was put in: the bytes before and after it are the file's own.
  const added = out.length - jpeg.length;
  assert.ok(added > 0 && added < 200);
  const at = out.findIndex((b, i) => b === 0xff && out[i + 1] === 0xe1);
  assert.deepEqual(out.subarray(0, at), jpeg.subarray(0, at));
  assert.deepEqual(out.subarray(at + added), jpeg.subarray(at));
  // And it still opens as the same picture.
  const meta = await sharp(out).metadata();
  assert.equal(meta.width, 64);
  assert.ok(meta.exif && meta.exif.length > 0);
  assert.deepEqual(await sharp(out).raw().toBuffer(), await sharp(jpeg).raw().toBuffer());
});

test("a file with no date, a WebP, or a JPEG that has EXIF already is saved as it is", async () => {
  const sharp = (await import("sharp")).default;
  const jpeg = new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).jpeg().toBuffer())], { type: "image/jpeg" });
  assert.equal(await withTakenAt(jpeg, undefined), jpeg);
  const webp = new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).webp().toBuffer())], { type: "image/webp" });
  assert.equal(await withTakenAt(webp, day("2026-07-14")), webp);
  const once = await withTakenAt(jpeg, day("2026-07-14"));
  assert.equal(await withTakenAt(once, day("2020-01-01")), once);
  // Through fetchOne: a kept photo gets it, a video doesn't.
  const signal = new AbortController().signal;
  const p = photo("a", "x", { takenAt: day("2026-07-14") });
  const got = await fetchOne({ photo: p, folder: "x", base: "01", file: "full", date: p.takenAt! }, async () => jpeg, signal);
  assert.ok("blob" in got && got.blob.size > jpeg.size);
  const clip = await fetchOne({ photo: { ...p, clip: { secs: 3, type: "video/mp4" } } as Photo, folder: "x", base: "01", file: "clip", date: p.takenAt! }, async () => jpeg, signal);
  assert.ok("blob" in clip && clip.blob === jpeg);
});
