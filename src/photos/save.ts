import { inShowOrder, type Photo } from "../core/mix";

/**
 * Saving everyone's photos once the show has started: which files, under which names, and how they get to the
 * person. Plain TypeScript, no React; the screen is src/app/Save.tsx. Nothing here fetches by itself: the caller
 * hands in `get` (src/photos/remote.ts, `fetchFile`), so the tests run in Node.
 *
 * On a computer it is one zip file: a folder for the mix, a folder in it for each person, and in each the files
 * named so they sort in the order they were taken ("03 2026-07-14 Sunset at the Miradouro.jpg"). The files are
 * stored, not compressed: JPEG, WebP and video are compressed already. Where the browser can write to a file as
 * it goes (`showSaveFilePicker`, Chrome and Edge), the zip goes straight to disk and only a few files are ever
 * held at once. Elsewhere it is built in memory and cut into parts of at most PART_BYTES each.
 *
 * On a phone it is the share sheet, a batch at a time (Chromium takes at most 10 files in one share, WebKit has
 * no stated limit but fails quietly on large ones): on an iPhone it offers "Save Images" into Photos.
 */

/** What a person sees as one thing to save. */
export interface SaveItem {
  photo: Photo;
  /** Its person's folder, cleaned for any file system. */
  folder: string;
  /** Its name without the extension: "03 2026-07-14 Sunset". */
  base: string;
  /** The video itself (`clip`), or the kept picture. */
  file: "clip" | "full";
  /** Taken, or else added: the file's date in the zip and on the phone. */
  date: number;
}

export interface SavePlan {
  /** The zip's top folder and file name: the mix's name, cleaned. */
  root: string;
  items: SaveItem[];
}

export interface SavePerson {
  id: string;
  name: string;
}

// ---- Names ----

const utf8 = new TextEncoder();
const graphemes = (s: string): string[] =>
  "Segmenter" in Intl ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map((g) => g.segment) : [...s];

/** Names Windows won't create, whatever follows the dot. */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/**
 * A name any file system takes: no slashes, colons or the other characters Windows refuses, no control
 * characters, no leading dot (a hidden file) or trailing dot or space (Windows drops them), not a reserved
 * Windows name, and at most `maxBytes` in UTF-8 (a file system counts bytes; 255 is the usual limit for a whole
 * name), cut between letters, never inside an emoji. Empty comes back as `fallback`.
 */
export function cleanName(name: string, maxBytes = 120, fallback = ""): string {
  let s = name
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    // "AC/DC: live" is "AC-DC live"; "10:30" is "10-30".
    .replace(/:(?=\s)/g, "")
    .replace(/[/\\|:]/g, "-")
    .replace(/[*?"<>]/g, "")
    // Every kind of space (a no-break space, a line separator) is one plain space.
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  if (utf8.encode(s).length > maxBytes) {
    let out = "";
    let bytes = 0;
    for (const g of graphemes(s)) {
      const n = utf8.encode(g).length;
      if (bytes + n > maxBytes) break;
      out += g;
      bytes += n;
    }
    s = out.replace(/[.\s-]+$/, "");
  }
  if (RESERVED.test(s)) s = `${s}_`;
  return s || fallback;
}

const two = (n: number) => String(n).padStart(2, "0");
/** The day it was taken, as on the calendar of the device saving it: "2026-07-14". */
export const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};
/** The extension for a file of this type; a type we don't know keeps the one planned. */
export const extFor = (type: string | undefined, planned: string) => EXT[(type ?? "").split(";")[0]!.trim().toLowerCase()] ?? planned;
/** The extension expected before the file is fetched: a video's own, a picture's JPEG (which src/photos/prepare.ts makes). */
export const plannedExt = (item: Pick<SaveItem, "photo" | "file">) => (item.file === "clip" ? extFor(item.photo.clip?.type, "mp4") : "jpg");

/**
 * Everything to save, in order: person by person as `people` lists them, and each person's in the order they were
 * taken (`inShowOrder`). `chosen` narrows it to some photo ids; without it, all of them. A photo by someone not in
 * `people` (they left) goes under "Someone". Two people with the same name get "Anna" and "Anna 2"; folders
 * differ even where the file system ignores case. A file's number is its place among all of its person's photos,
 * so saving a few again gives them the same names as before.
 */
export function planSave(title: string, photos: readonly Photo[], people: readonly SavePerson[], chosen?: ReadonlySet<string>): SavePlan {
  const byPerson = new Map<string, Photo[]>();
  for (const p of photos) byPerson.set(p.by, [...(byPerson.get(p.by) ?? []), p]);
  const order = [...people.filter((m) => byPerson.has(m.id)), ...[...byPerson.keys()].filter((id) => !people.some((m) => m.id === id)).map((id) => ({ id, name: "Someone" }))];
  const taken = new Set<string>();
  const items: SaveItem[] = [];
  for (const m of order) {
    const theirs = inShowOrder(byPerson.get(m.id)!);
    if (!theirs.some((p) => !chosen || chosen.has(p.id))) continue;
    const name = cleanName(m.name, 60, "Someone");
    let folder = name;
    for (let n = 2; taken.has(folder.toLowerCase()); n++) folder = `${name} ${n}`;
    taken.add(folder.toLowerCase());
    const width = theirs.length > 99 ? 3 : 2;
    theirs.forEach((photo, i) => {
      if (chosen && !chosen.has(photo.id)) return;
      const parts = [String(i + 1).padStart(width, "0"), photo.takenAt ? dayOf(photo.takenAt) : "", cleanName(photo.title ?? "", 100)].filter(Boolean);
      items.push({ photo, folder, base: parts.join(" "), file: photo.clip ? "clip" : "full", date: photo.takenAt ?? photo.addedAt });
    });
  }
  return { root: cleanName(title, 80, "Memory Mix"), items };
}

// ---- CRC-32 ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 as zip uses it. Pass the previous result to go on over the next piece. */
export function crc32(data: Uint8Array, prev = 0): number {
  let c = (prev ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- Zip, stored ----

/** A piece of the zip on its way out: header bytes, or a whole file as the browser holds it. */
export type ZipPart = Uint8Array | Blob;

const U32 = 0xffffffff;

/**
 * A zip writer that stores (no compression) and hands its bytes out in order as it goes: nothing but the central
 * directory (about 100 bytes a file) is kept. Each file is given whole, with its size and CRC-32 already known, so
 * there are no data descriptors and any unzip reads it. Names are UTF-8 (flag bit 11). The date is in the DOS
 * fields (local time) and, exact and in UTC, in an extended-timestamp field. Past 4 GiB (`limit`, lower only in
 * tests), offsets go into ZIP64 fields and a ZIP64 end record is written; below it, the zip is plain.
 */
export class ZipWriter {
  private at = 0;
  private central: Uint8Array[] = [];
  private names = new Set<string>();
  count = 0;

  constructor(
    private readonly out: (part: ZipPart) => Promise<void> | void,
    private readonly limit = U32,
  ) {}

  /** Bytes written so far. */
  get size() {
    return this.at;
  }

  /** The bytes a file with this name adds before its data. */
  static headerBytes(name: string) {
    return 30 + utf8.encode(name).length + 9;
  }

  private async emit(part: ZipPart) {
    await this.out(part);
    this.at += part instanceof Uint8Array ? part.length : part.size;
  }

  /** Add a file. `name` is its path inside the zip, with forward slashes; the same name twice gets " 2" before the extension. */
  async add(name: string, data: ZipPart, crc: number, date: number) {
    const size = data instanceof Uint8Array ? data.length : data.size;
    if (size >= U32) throw new Error("A file in a zip without ZIP64 sizes must be under 4 GiB");
    name = this.unique(name);
    const nameBytes = utf8.encode(name);
    const { time, day } = dosDate(date);
    const unix = Math.max(0, Math.min(U32, Math.floor(date / 1000)));
    const offset = this.at;

    const local = new DataView(new ArrayBuffer(30 + nameBytes.length + 9));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed: 2.0
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 9, true);
    new Uint8Array(local.buffer).set(nameBytes, 30);
    writeTimestamp(local, 30 + nameBytes.length, unix);
    await this.emit(new Uint8Array(local.buffer));
    await this.emit(data);

    const big = offset >= this.limit;
    const extra = 9 + (big ? 12 : 0);
    const c = new DataView(new ArrayBuffer(46 + nameBytes.length + extra));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, (3 << 8) | 45, true); // made by: Unix, 4.5 (so unzip gives the file ordinary permissions)
    c.setUint16(6, big ? 45 : 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, day, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, nameBytes.length, true);
    c.setUint16(30, extra, true);
    c.setUint16(32, 0, true); // comment
    c.setUint16(34, 0, true); // disk
    c.setUint16(36, 0, true); // internal attributes
    c.setUint32(38, (0o100644 << 16) >>> 0, true); // a regular file, rw-r--r--
    c.setUint32(42, big ? U32 : offset, true);
    new Uint8Array(c.buffer).set(nameBytes, 46);
    writeTimestamp(c, 46 + nameBytes.length, unix);
    if (big) {
      const z = 46 + nameBytes.length + 9;
      c.setUint16(z, 0x0001, true);
      c.setUint16(z + 2, 8, true);
      c.setBigUint64(z + 4, BigInt(offset), true);
    }
    this.central.push(new Uint8Array(c.buffer));
    this.count++;
  }

  /** The central directory and the end records. The writer takes nothing after this. */
  async finish() {
    const start = this.at;
    for (const c of this.central) await this.emit(c);
    const cdSize = this.at - start;
    this.central = [];
    const zip64 = start >= this.limit || cdSize >= this.limit || this.count >= 0xffff;
    if (zip64) {
      const end64At = this.at;
      const e = new DataView(new ArrayBuffer(56 + 20));
      e.setUint32(0, 0x06064b50, true);
      e.setBigUint64(4, 44n, true);
      e.setUint16(12, (3 << 8) | 45, true);
      e.setUint16(14, 45, true);
      e.setUint32(16, 0, true);
      e.setUint32(20, 0, true);
      e.setBigUint64(24, BigInt(this.count), true);
      e.setBigUint64(32, BigInt(this.count), true);
      e.setBigUint64(40, BigInt(cdSize), true);
      e.setBigUint64(48, BigInt(start), true);
      // The locator: where the record above is.
      e.setUint32(56, 0x07064b50, true);
      e.setUint32(60, 0, true);
      e.setBigUint64(64, BigInt(end64At), true);
      e.setUint32(72, 1, true);
      await this.emit(new Uint8Array(e.buffer));
    }
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, zip64 ? 0xffff : this.count, true);
    e.setUint16(10, zip64 ? 0xffff : this.count, true);
    e.setUint32(12, zip64 ? U32 : cdSize, true);
    e.setUint32(16, zip64 ? U32 : start, true);
    await this.emit(new Uint8Array(e.buffer));
  }

  private unique(name: string) {
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > name.lastIndexOf("/") ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let out = name;
    for (let n = 2; this.names.has(out.toLowerCase()); n++) out = `${stem} ${n}${ext}`;
    this.names.add(out.toLowerCase());
    return out;
  }
}

function dosDate(t: number) {
  const d = new Date(Math.max(t, new Date(1980, 0, 1).getTime()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    day: ((Math.min(d.getFullYear(), 2107) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** The extended-timestamp field (0x5455) with only the modification time: 9 bytes. */
function writeTimestamp(v: DataView, at: number, unix: number) {
  v.setUint16(at, 0x5455, true);
  v.setUint16(at + 2, 5, true);
  v.setUint8(at + 4, 1);
  v.setUint32(at + 5, unix, true);
}

// ---- Fetching, in order, a few ahead ----

/** Fetch one item's bytes: src/photos/remote.ts `fetchFile` in the app. Rejects with `{ status }` from the server. */
export type GetFile = (item: SaveItem, signal: AbortSignal) => Promise<Blob>;

export interface Progress {
  /** Items finished (saved or given up on). */
  done: number;
  total: number;
  /** Bytes fetched so far. */
  bytes: number;
}

/** What happened to one item. */
export type Got = { item: SaveItem; blob: Blob; name: string } | { item: SaveItem; error: unknown };

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

// ---- The date a photo was taken, back in its file ----

/** "2026:07:14 18:05:09": EXIF's way of writing a time, on this device's clock. */
const exifTime = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}:${p(d.getMonth() + 1)}:${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
/** "+02:00": how far this device's clock was from UTC at that moment. */
const exifOffset = (d: Date) => {
  const m = -d.getTimezoneOffset();
  const a = Math.abs(m);
  return `${m < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
};

/**
 * A small EXIF block (an APP1 segment) that says when a photo was taken: DateTime in the main directory, and
 * DateTimeOriginal, DateTimeDigitized and their offset from UTC in the EXIF directory. Nothing else.
 */
export function exifDateSegment(takenAt: number): Uint8Array {
  const d = new Date(takenAt);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0)).concat(0);
  const time = ascii(exifTime(d)); // 20 bytes
  const off = ascii(exifOffset(d)); // 7 bytes
  // The TIFF part, little-endian. Offsets count from its first byte.
  type Entry = { tag: number; type: number; data: number[] };
  const ifd0: Entry[] = [{ tag: 0x0132, type: 2, data: time }, { tag: 0x8769, type: 4, data: [] }];
  const exif: Entry[] = [{ tag: 0x9003, type: 2, data: time }, { tag: 0x9004, type: 2, data: time }, { tag: 0x9011, type: 2, data: off }, { tag: 0x9012, type: 2, data: off }];
  const dirBytes = (n: number) => 2 + n * 12 + 4;
  const ifd0At = 8;
  const ifd0DataAt = ifd0At + dirBytes(ifd0.length);
  const ifd0Data = ifd0.filter((e) => e.data.length > 4).reduce((n, e) => n + e.data.length, 0);
  const exifAt = ifd0DataAt + ifd0Data;
  const exifDataAt = exifAt + dirBytes(exif.length);
  const total = exifDataAt + exif.filter((e) => e.data.length > 4).reduce((n, e) => n + e.data.length, 0);
  const tiff = new Uint8Array(total);
  const v = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 0x2a, 0x00]);
  v.setUint32(4, ifd0At, true);
  const dir = (at: number, entries: Entry[], dataAt: number, next = 0) => {
    v.setUint16(at, entries.length, true);
    let p = dataAt;
    entries.forEach((e, k) => {
      const o = at + 2 + k * 12;
      v.setUint16(o, e.tag, true);
      v.setUint16(o + 2, e.type, true);
      if (e.tag === 0x8769) {
        v.setUint32(o + 4, 1, true);
        v.setUint32(o + 8, exifAt, true);
        return;
      }
      v.setUint32(o + 4, e.data.length, true);
      if (e.data.length <= 4) tiff.set(e.data, o + 8);
      else {
        v.setUint32(o + 8, p, true);
        tiff.set(e.data, p);
        p += e.data.length;
      }
    });
    v.setUint32(at + 2 + entries.length * 12, next, true);
  };
  dir(ifd0At, ifd0, ifd0DataAt);
  dir(exifAt, exif, exifDataAt);
  const head = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
  const len = 2 + head.length + tiff.length;
  const seg = new Uint8Array(2 + len);
  seg.set([0xff, 0xe1, len >> 8, len & 0xff, ...head]);
  seg.set(tiff, 4 + head.length);
  return seg;
}

/**
 * A kept photo is redrawn before it is sent (src/photos/prepare.ts), which drops the date its file carried: a
 * phone would then file it under the day it was saved. For a JPEG with a known date, the date goes back in, as
 * an EXIF block after the JPEG's first marker (after its JFIF block, if it has one); every other byte stays as
 * it was. Anything else (WebP, a file that already has EXIF, bytes that aren't a JPEG) comes back untouched.
 */
export async function withTakenAt(blob: Blob, takenAt: number | undefined): Promise<Blob> {
  if (takenAt === undefined || !Number.isFinite(takenAt)) return blob;
  const head = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
  if (head[0] !== 0xff || head[1] !== 0xd8) return blob;
  let at = 2;
  // Walk the segments before the picture: skip JFIF (APP0), stop if there's an EXIF block already.
  for (let p = 2; p + 4 <= head.length && head[p] === 0xff; ) {
    const marker = head[p + 1]!;
    const len = (head[p + 2]! << 8) | head[p + 3]!;
    if (marker === 0xe1 && head[p + 4] === 0x45 && head[p + 5] === 0x78) return blob;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0xe0) at = p + 2 + len;
    p += 2 + len;
  }
  return new Blob([blob.slice(0, at), exifDateSegment(takenAt) as BlobPart, blob.slice(at)], { type: blob.type || "image/jpeg" });
}

/** Gone (404), not ours to see (403), or the mix is over (410): trying again won't help. */
const final = (e: unknown) => [403, 404, 410].includes((e as { status?: number })?.status ?? 0);

/** Fetch one, trying again twice after a dropped connection. A stop is passed through as it is. */
export async function fetchOne(item: SaveItem, get: GetFile, signal: AbortSignal, waits = [1000, 3000]): Promise<Got> {
  for (let attempt = 0; ; attempt++) {
    try {
      const got = await get(item, signal);
      // A kept photo gets back the date it was taken: in a phone's Photos it lands on that day, not today.
      const blob = item.file === "full" ? await withTakenAt(got, item.photo.takenAt) : got;
      return { item, blob, name: `${item.base}.${extFor(blob.type, plannedExt(item))}` };
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (final(error) || attempt >= waits.length) return { item, error };
      await wait(waits[attempt]!, signal);
    }
  }
}

/**
 * Every item, fetched `ahead` at a time and yielded in order: the next few are on their way while one is written,
 * and no more than that is held. Stopping (`signal`) ends it with the signal's reason.
 */
export async function* fetchInOrder(items: readonly SaveItem[], get: GetFile, signal: AbortSignal, ahead = 3, waits?: number[]): AsyncGenerator<Got> {
  const jobs = new Map<number, Promise<Got>>();
  const start = (i: number) => {
    if (i >= items.length || jobs.has(i)) return;
    const job = fetchOne(items[i]!, get, signal, waits);
    job.catch(() => undefined); // Seen when awaited; a stop shouldn't also be an unhandled rejection.
    jobs.set(i, job);
  };
  for (let i = 0; i < items.length; i++) {
    for (let j = i; j < i + ahead; j++) start(j);
    const got = await jobs.get(i)!;
    jobs.delete(i);
    if (signal.aborted) throw signal.reason;
    yield got;
  }
}

// ---- The zip, to a file or to memory ----

/** Where the zip's bytes go. `part` starts a new zip file; `finish` ends the last one. */
export interface ZipSink {
  /** A new zip file begins. `index` counts from 1. */
  open(index: number): Promise<void> | void;
  write(part: ZipPart): Promise<void> | void;
  /** The zip file `index` is whole. `last`: no more come after it. */
  close(index: number, last: boolean): Promise<void> | void;
}

export interface ZipResult {
  saved: number;
  /** Items that couldn't be fetched after trying again. */
  missed: SaveItem[];
  /** How many zip files it took. */
  parts: number;
  bytes: number;
}

/** A zip that's held in memory is cut here, so no browser is asked for one huge blob: 1 GB a part. */
export const PART_BYTES = 1_000_000_000;

/**
 * Write the plan as zip files to `sink`: `${root}/${folder}/${name}`. When `maxBytes` is given, a file that would
 * take the zip past it starts a new one (a part holds at least one file, whatever its size).
 */
export async function writeZip(
  plan: SavePlan,
  get: GetFile,
  sink: ZipSink,
  { signal, onProgress, maxBytes = Infinity, ahead, waits, limit }: { signal: AbortSignal; onProgress?(p: Progress): void; maxBytes?: number; ahead?: number; waits?: number[]; limit?: number },
): Promise<ZipResult> {
  let part = 1;
  await sink.open(part);
  let zip = new ZipWriter((p) => sink.write(p), limit);
  const progress: Progress = { done: 0, total: plan.items.length, bytes: 0 };
  const missed: SaveItem[] = [];
  let saved = 0;
  let total = 0;
  onProgress?.({ ...progress });
  for await (const got of fetchInOrder(plan.items, get, signal, ahead, waits)) {
    if ("error" in got) missed.push(got.item);
    else {
      const path = `${plan.root}/${got.item.folder}/${got.name}`;
      const room = ZipWriter.headerBytes(path) + got.blob.size + 200;
      if (zip.count > 0 && zip.size + room > maxBytes) {
        await zip.finish();
        total += zip.size;
        await sink.close(part, false);
        await sink.open(++part);
        zip = new ZipWriter((p) => sink.write(p), limit);
      }
      const crc = crc32(new Uint8Array(await got.blob.arrayBuffer()));
      if (signal.aborted) throw signal.reason;
      await zip.add(path, got.blob, crc, got.item.date);
      saved++;
      progress.bytes += got.blob.size;
    }
    progress.done++;
    onProgress?.({ ...progress });
  }
  await zip.finish();
  total += zip.size;
  await sink.close(part, true);
  return { saved, missed, parts: part, bytes: total };
}

/** The zip's file name: "Lisbon 2026.zip", or "Lisbon 2026, part 2.zip" when it took several. */
export const zipName = (root: string, part: number, parts: number) => (parts > 1 ? `${root}, part ${part}.zip` : `${root}.zip`);

/** Zip files held in memory, cut at PART_BYTES. `onPart` gets each one as it is finished. */
export function memorySink(onPart: (index: number, blob: Blob, last: boolean) => void): ZipSink {
  let parts: ZipPart[] = [];
  return {
    open: () => void (parts = []),
    write: (p) => void parts.push(p),
    close: (index, last) => {
      onPart(index, new Blob(parts as BlobPart[], { type: "application/zip" }), last);
      parts = [];
    },
  };
}

/** The minimum of the File System Access API we use, typed here: not every lib.dom has it. */
export interface WritableFile {
  write(data: ZipPart): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}
export interface SaveFileHandle {
  name: string;
  createWritable(): Promise<WritableFile>;
}
type PickerWindow = { showSaveFilePicker?(options: { suggestedName?: string; types?: { description: string; accept: Record<string, string[]> }[] }): Promise<SaveFileHandle> };

/** Can this browser write a file as it goes (Chrome and Edge on a computer)? */
export const canWriteFile = () => typeof window !== "undefined" && typeof (window as unknown as PickerWindow).showSaveFilePicker === "function";

/** Ask where to save the zip. Must be called straight from a tap or click. `undefined` when the person backed out. */
export async function pickZipFile(suggestedName: string): Promise<SaveFileHandle | undefined> {
  try {
    return await (window as unknown as PickerWindow).showSaveFilePicker!({ suggestedName, types: [{ description: "Zip file", accept: { "application/zip": [".zip"] } }] });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") return undefined;
    throw e;
  }
}

/** One zip, written to the chosen file as it is made. Only one part: a file on disk has no reason to be cut. */
export function fileSink(writable: WritableFile): ZipSink {
  return {
    open: () => undefined,
    write: (p) => writable.write(p),
    close: () => writable.close(),
  };
}

/** Hand a file to the browser to download, from a tap or not. The address is let go a minute later. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---- The phone's share sheet, a batch at a time ----

/** Chromium refuses a share of more than 10 files (and on a computer, more than 50 MB). */
export const SHARE_FILES = 10;
export const SHARE_BYTES = 45_000_000;

type ShareNavigator = Navigator & { canShare?(data: ShareData): boolean };

/** Would this browser take these files in its share sheet? */
export function canShareFiles(files: File[]): boolean {
  const nav = typeof navigator === "undefined" ? undefined : (navigator as ShareNavigator);
  if (!nav?.share || !nav.canShare) return false;
  try {
    return nav.canShare({ files });
  } catch {
    return false;
  }
}

/**
 * Share rather than zip: a phone or a tablet (a touch screen first) whose browser takes a photo in its share
 * sheet. A computer gets the zip even where it could share: a share sheet there doesn't save to a folder.
 */
export function shareIsTheWay(): boolean {
  if (typeof matchMedia === "undefined" || !matchMedia("(pointer: coarse)").matches) return false;
  return canShareFiles([new File([new Uint8Array(1)], "photo.jpg", { type: "image/jpeg" })]);
}

/** The name a file goes by on the phone: its person first, since the folders are gone. */
export const shareName = (got: { item: SaveItem; name: string }) => `${got.item.folder} ${got.name}`;

export interface Batch {
  files: File[];
  /** Items in this batch, in order. */
  items: SaveItem[];
  /** Where the batch starts and ends among all the items, counting from 1, for "11 to 20". */
  from: number;
  to: number;
}

/**
 * The items cut into batches for the share sheet, fetched as they are asked for: up to SHARE_FILES files and
 * about SHARE_BYTES each. A file the share sheet won't take (`accepts`, a .mov in Chrome for one) goes to
 * `unshareable` instead, to be downloaded; one that won't come after trying again goes to `missed`.
 */
export class ShareBatches {
  private index = 0;
  private held?: Got;
  readonly unshareable: { file: File; item: SaveItem }[] = [];
  readonly missed: SaveItem[] = [];
  bytes = 0;

  constructor(
    private readonly items: readonly SaveItem[],
    private readonly get: GetFile,
    private readonly accepts: (files: File[]) => boolean = canShareFiles,
    private readonly maxFiles = SHARE_FILES,
    private readonly maxBytes = SHARE_BYTES,
    private readonly waits?: number[],
  ) {}

  get total() {
    return this.items.length;
  }
  /** How many have been fetched (or given up on). */
  get done() {
    return this.index;
  }

  /** The next batch, or undefined when there are no more. `onItem` hears each one come in. */
  async next(signal: AbortSignal, onItem?: () => void): Promise<Batch | undefined> {
    const files: File[] = [];
    const items: SaveItem[] = [];
    let bytes = 0;
    let from = 0;
    let to = 0;
    while (files.length < this.maxFiles) {
      let got = this.held;
      this.held = undefined;
      if (!got) {
        if (this.index >= this.items.length) break;
        got = await fetchOne(this.items[this.index]!, this.get, signal, this.waits);
        this.index++;
        this.bytes += "blob" in got ? got.blob.size : 0;
        onItem?.();
      }
      const at = this.items.indexOf(got.item) + 1;
      if ("error" in got) {
        this.missed.push(got.item);
        continue;
      }
      const file = new File([got.blob], shareName(got), { type: got.blob.type, lastModified: got.item.date });
      if (!this.accepts([file])) {
        this.unshareable.push({ file, item: got.item });
        continue;
      }
      // Too much for this batch: it starts the next one.
      if (files.length && bytes + file.size > this.maxBytes) {
        this.held = got;
        break;
      }
      files.push(file);
      items.push(got.item);
      bytes += file.size;
      from ||= at;
      to = at;
    }
    return files.length ? { files, items, from, to } : undefined;
  }
}
