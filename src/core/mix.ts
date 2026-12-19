import { RANK, type Member, type Op } from "spaces-kit/protocol";

/**
 * Memory Mix's own part, in one plain module (no React, no DOM): the Worker, the web app and anything
 * else import this file. A mix is one space: a few photos per friend, made into a slideshow you watch
 * together, and gone from the server on a date everyone can see.
 *
 * THE CONTRACT. Change it only together with everything that reads it (worker/, src/photos/, src/app/, src/show/).
 *
 * Ops (all v1):
 *   photo.add     { title?, place?, lat?, lon?, takenAt?, w, h, clip? }   the op's id is the photo's id; its files
 *                                                                          are uploaded BEFORE the op is sent
 *   photo.edit    { id, title?, place?, lat?, lon?, takenAt?, show? }      the uploader only; null clears a field
 *   photo.remove  { id }                                                   the uploader, or an admin; the files go too
 *   show.open     {}                                                       whoever made the mix (admins and up): the show
 *                                                                          has started; from here on everyone sees every photo
 *   show.order    { order }                                                whoever may start the show (admins and up), before or
 *                                                                          during it: SHOW_ORDERS, the order the show plays in
 *   person.color  { color, shape? }                                        yourself: one of AVATAR_COLORS; `shape`, once, the
 *                                                                          seed of your splot (SHAPE_SEED), so the splot you
 *                                                                          typed your name into before you were in stays yours
 *   person.hello  { text }                                                 yourself: a greeting for the show's opening, at most
 *                                                                          GREETING_MAX characters; empty takes it away
 *   person.done   { done }                                                 yourself: "I've added everything I'm going to add"
 *   person.face   { at }                                                   yourself: "my picture changed"; the picture itself is
 *                                                                          uploaded BEFORE the op is sent; `at: 0` takes it away
 *
 * PEOPLE. Each person has a name (the kit's `member.name`), a colour, a picture of themselves, a greeting
 * and a "done" mark. The show opens with them: everyone arrives with their picture and name, and what they
 * wrote comes out as a speech bubble. Names, colours, pictures and "done" are for everyone from the start
 * (they are how the group sees who is in and who is ready). A greeting is part of the show: the app keeps
 * it to its writer until the show starts, like titles and places.
 *
 * SECRET UNTIL THE SHOW. Before `show.open`, a photo's files are handed only to whoever added it: not to the
 * other members, not to a big screen that watches. The app shows each person their own photos and how many
 * the others have added. (Titles and places travel in the log, which every member's device holds: the app
 * hides them until the show, the server can't. The pictures and videos themselves it can, and does.)
 *
 * A "photo" is one thing a person adds to the mix. It may be a short video: then it has `clip: { secs, type }`,
 * its `full` and `thumb` files are a still from it (the poster), and a third file, `clip`, is the video itself.
 *
 * Where it was taken (`lat`, `lon`) is only ever there because the person said so, and only to two decimals
 * (about a kilometre): `roundPosition`. The exact position in a file never leaves the device.
 *
 * `show` is how its uploader wants it presented (ShowPrefs): whole or filling the screen, around which point,
 * for how long, and for a video its sound and which part plays.
 *
 * The space's info (the kit's `space.info`, set when the mix is made, shown on the invite preview):
 *   { v: 1, perPerson, expiresAt }
 *
 * The app's routes, under /api/spaces/:id/app (the kit has checked the caller before they run):
 *   PUT    /photos/:photoId/full    raw image bytes (image/jpeg or image/webp), at most FULL_MAX_BYTES    members, editor and up
 *   PUT    /photos/:photoId/thumb   raw image bytes, at most THUMB_MAX_BYTES                              members, editor and up
 *   GET    /photos/:photoId/full    the bytes; `Cache-Control: private, max-age=31536000, immutable`      its uploader; once the show is open,
 *   GET    /photos/:photoId/thumb   the same                                                              members and view-link watchers too
 *   PUT    /photos/:photoId/clip    raw video bytes (CLIP_TYPES), at most CLIP_MAX_BYTES, read as a       members, editor and up
 *                                   stream and kept in pieces (one SQLite row holds 2 MB)
 *   GET    /photos/:photoId/clip    the video, streamed, with its type and length                         as the pictures: its uploader, then everyone
 *   DELETE /photos/:photoId         an upload that never became a photo                                    its uploader
 *   PUT    /people/me/face          raw image bytes (IMAGE_TYPES), at most FACE_MAX_BYTES: your picture    members, editor and up
 *   GET    /people/:memberId/face   that person's picture; `Cache-Control: private, no-cache` with an     members and view-link watchers,
 *                                   ETag (it can change), 404 when they have none                          before the show too
 *   DELETE /people/me/face          take your picture away                                                 yourself
 *   POST   /live                    JSON LiveState; the space sends { t: "live", by, ...state, at } to    members
 *                                   everyone connected (watchers too) and stores nothing
 *   GET    /status                  JSON MixStatus                                                         members and watchers
 * Errors are JSON `{ error: string }` with 400, 403 (over your limit, or not yours to see yet: then with
 * `code: "not-open"`), 404, 409 (replaced while it was uploading), 413 (too large), 415 or 410 (expired).
 * Room (see "Room" below): 403 "this mix has no room for more photos" (`code: "full"`); 403 "there's no more room
 * for videos in this mix; photos still fit" (`code: "no-video-room"`); and when Cloudflare refuses a write the mix
 * didn't expect to fail, 503 with `code: "server-full"` (the account's storage is used up) or `code: "today"` (the
 * day's free allowance is used up), so a person reads a sentence and nothing is left half written.
 */

// ---- Limits ----

// ---- Room: what one mix may hold on the server ----
//
// A mix is one SQLite-backed Durable Object, and everything in it (photos, videos, pictures of people, the log,
// links) is in its database. docs/cloudflare-free-plan.md has the plan's limits and the sums behind these numbers.

/**
 * THE PLAN: how much one Durable Object may store. Workers Free: 1 GB (1,000,000,000 bytes). Moving to Workers
 * Paid: change this to 10_000_000_000 and nothing else; everything below follows from it.
 * (developers.cloudflare.com/durable-objects/platform/limits, FAQ "exceeds its storage limit", read 2026-12-12.)
 */
export const PLAN_BYTES_PER_MIX = 1_000_000_000;
/** The kit's size cap (`maxBytes`): 95% of the plan's, so SQLite's own pages, the kit's reserve above its cap and uploads racing each other stay under Cloudflare's limit. */
export const MIX_MAX_BYTES = Math.floor(PLAN_BYTES_PER_MIX * 0.95);
/**
 * The kit's log, for a mix (`maxOps`, `maxOpBytes`; the kit's defaults are 100,000 and 16 KB, 1.6 GB at worst).
 * A busy mix of 30 people writes a few thousand ops (a photo is one `photo.add` and a few `photo.edit`; a person a
 * dozen more); the largest op is a `space.info` of up to 2 KB. A full log stops photos and names, never the show.
 */
export const MIX_MAX_OPS = 10_000;
export const MIX_MAX_OP_BYTES = 4 * 1024;
/** What one op can take in the database at most: its body plus the row (id, kind, author, time) and its index entry. */
const LOG_ROW_BYTES = MIX_MAX_OP_BYTES + 512;
/** Kept under the cap for everything but pictures and videos: the longest log (46 MB) and 4 MB for people, keys and links. Uploads stop this far below the cap. */
export const ROOM_FOR_THE_REST = MIX_MAX_OPS * LOG_ROW_BYTES + 4_000_000;
/** What photos, videos and pictures of people may take in a mix, together: about 900 MB on Workers Free. */
export const MEDIA_MAX_BYTES = MIX_MAX_BYTES - ROOM_FOR_THE_REST;

/** People in one mix. */
export const MAX_PEOPLE = 30;
/** The long edge of a photo as it's kept, in px. Shrunk on the device before it's sent. */
export const FULL_EDGE = 2048;
export const THUMB_EDGE = 480;
/** A Durable Object's SQLite holds at most 2 MB in one row; the photo is one row. */
export const FULL_MAX_BYTES = 1_900_000;
export const THUMB_MAX_BYTES = 200_000;
/** The most one photo (or a video's still) may weigh, both its files: what a photo not yet added is held room for. */
export const PHOTO_MAX_BYTES = FULL_MAX_BYTES + THUMB_MAX_BYTES;
/** A person's picture of themselves: square, FACE_EDGE px, shrunk on the device like a photo. */
export const FACE_EDGE = 512;
export const FACE_MAX_BYTES = 150_000;

/** Photos each person may add, when the mix doesn't say. */
export const PER_PERSON_DEFAULT = 12;
/**
 * The most a mix may let each person add: as many as fit for MAX_PEOPLE people at the largest size, up to 30.
 * PHOTOS FIRST: everyone in a mix always has room for all their photos (worker/index.ts holds it back from
 * videos), so this must fit. Workers Free: 14 (the app offers 12); Workers Paid: 30.
 */
export const PER_PERSON_MAX = Math.min(30, Math.floor((MEDIA_MAX_BYTES - MAX_PEOPLE * FACE_MAX_BYTES) / (MAX_PEOPLE * PHOTO_MAX_BYTES)));
/** A greeting has to fit a speech bubble read from the couch. */
export const GREETING_MAX = 140;
export const TITLE_MAX = 80;
export const PLACE_MAX = 80;
export const IMAGE_TYPES = ["image/jpeg", "image/webp"] as const;
/**
 * A short video. The phone makes it smaller before sending it (src/photos/shrink-plan.ts): 1080p H.264 at 4 Mbit/s,
 * so 30 seconds come to about 16 MB with the sound. CLIP_MAX_BYTES is that for 30.5 seconds with the loudest sound a
 * phone records, 16.6 MB, and 20% on top for phone encoders that go over the bitrate they were asked for. A phone
 * that can't make a video smaller sends the original if it is under this too (MP4, MOV or WebM). With two a person,
 * ten people get all their photos and two videos each even at the largest sizes, with 246 MB to spare (see "Room"
 * below). Videos take what photos leave, first come, first served.
 */
export const CLIP_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export const CLIP_MAX_BYTES = 20_000_000;
export const CLIP_MAX_SECONDS = 30;
/** How many of a person's photos may be videos. */
export const CLIPS_PER_PERSON = 2;
/** How long a photo stays on screen when its uploader doesn't say, and the range they may pick from, in seconds. */
export const SLIDE_SECONDS = 6;
export const SLIDE_SECONDS_MIN = 2;
export const SLIDE_SECONDS_MAX = 20;

const DAY = 24 * 60 * 60 * 1000;
/** How long a mix can live, offered when it's made. */
export const TTL_CHOICES_DAYS = [1, 7, 30] as const;
export const TTL_DEFAULT_DAYS = 7;
export const TTL_MAX_DAYS = 90;
export const ttlMs = (days: number) => days * DAY;

// ---- Info ----

/** A type, not an interface: it has to fit the kit's `SpaceInfo` (a record) as it is. */
export type MixInfo = {
  v: 1;
  /** Photos each person may add. */
  perPerson: number;
  /** When the server deletes the mix and its photos, ms since the epoch. */
  expiresAt: number;
};

export const newMixInfo = (days: number = TTL_DEFAULT_DAYS, perPerson: number = PER_PERSON_DEFAULT, now = Date.now()): MixInfo => ({
  v: 1,
  perPerson: clampInt(perPerson, 1, PER_PERSON_MAX, PER_PERSON_DEFAULT),
  expiresAt: now + ttlMs(clampInt(days, 1, TTL_MAX_DAYS, TTL_DEFAULT_DAYS)),
});

/** A mix's info as this build understands it, whatever was stored: always usable. */
export function readMixInfo(info: unknown): { perPerson: number; expiresAt?: number } {
  const i = (info ?? {}) as Partial<MixInfo>;
  return {
    perPerson: clampInt(i.perPerson, 1, PER_PERSON_MAX, PER_PERSON_DEFAULT),
    ...(typeof i.expiresAt === "number" && Number.isFinite(i.expiresAt) ? { expiresAt: i.expiresAt } : {}),
  };
}

/** Is this what `space.info` may be set to? Used by the server for a new mix and for a change. `created`: when the mix was made. */
export function checkMixInfo(info: unknown, created: number): true | string {
  const i = (info ?? {}) as Partial<MixInfo>;
  if (i.v !== 1) return "unknown mix version; update the app";
  if (!Number.isInteger(i.perPerson) || i.perPerson! < 1 || i.perPerson! > PER_PERSON_MAX) return `a mix takes 1 to ${PER_PERSON_MAX} photos per person`;
  if (typeof i.expiresAt !== "number" || !Number.isFinite(i.expiresAt)) return "a mix needs a date it ends on";
  if (i.expiresAt > created + ttlMs(TTL_MAX_DAYS) + DAY) return `a mix lasts ${TTL_MAX_DAYS} days at most`;
  return true;
}

// ---- State ----

/** A video's own facts. */
export interface Clip {
  /** Its length in seconds. */
  secs: number;
  /** Its media type, one of CLIP_TYPES. */
  type: string;
}

/** How the uploader wants it presented. Every field is optional; the show has a default for each. */
export interface ShowPrefs {
  /** `whole`: all of it, nothing cut off (the default). `fill`: it fills the screen, cut around `fx`, `fy`. */
  fit?: "whole" | "fill";
  /** The point that matters, 0 to 1 from the left and from the top: what stays in view when it's cut, and where a slow zoom heads. */
  fx?: number;
  fy?: number;
  /** A photo: seconds on screen (SLIDE_SECONDS_MIN to SLIDE_SECONDS_MAX). */
  secs?: number;
  /** A video: play it with its sound. Without this it plays silent. */
  sound?: boolean;
  /** A video: the part that plays, in seconds from its start. */
  from?: number;
  to?: number;
}

/** Where it was taken, as shared: two decimals, about a kilometre. */
export const roundPosition = (lat: number, lon: number) => ({ lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 });

export interface Photo {
  id: string;
  /** Member id of whoever added it. */
  by: string;
  title?: string;
  /** Where it was taken, as the person wrote it: "Lisbon", "Anna's balcony". */
  place?: string;
  lat?: number;
  lon?: number;
  /** When it was taken (from the photo's own data when it has it), ms since the epoch. */
  takenAt?: number;
  /** The kept picture's size in px, so the screen can hold its place before it loads. */
  w: number;
  h: number;
  /** When it was added (the author's clock), for display. */
  addedAt: number;
  /** Set when it's a video. */
  clip?: Clip;
  show?: ShowPrefs;
}

export interface MixState {
  photos: Photo[];
  /** The colour each person picked, by member id. Missing, or shared with someone who joined earlier: `personColors` gives them one. */
  colors?: Record<string, string>;
  /** When the show was started (the author's clock). Set: everyone sees every photo. */
  openedAt?: number;
  /** Member id of whoever started it. */
  openedBy?: string;
  /** What each person set about themselves besides their colour, by member id. */
  people?: Record<string, Person>;
  /** The order the show plays in. Left out: by date. */
  order?: ShowOrder;
}

/** By date (the chapters, the maps and the closing route follow it), or mixed: shuffled, one person after another. */
export const SHOW_ORDERS = ["date", "mixed"] as const;
export type ShowOrder = (typeof SHOW_ORDERS)[number];

export interface Person {
  /** Their greeting for the show's opening. */
  hello?: string;
  /** They have added everything they're going to add. */
  done?: boolean;
  /** Set when they have a picture: when it last changed (their clock). Put it in the picture's address so a new one is fetched. */
  face?: number;
  /** The seed their splot is cut from (src/app/splot.ts), when they brought one: see `shapeOf`. */
  shape?: string;
}

export const personOf = (state: Pick<MixState, "people">, memberId: string): Person => state.people?.[memberId] ?? {};
/**
 * A person's splot shape seed, the same on every device from the state alone: the one they brought from the join
 * screen (which is drawn before they have a member id), or else their member id.
 */
export const shapeOf = (state: Pick<MixState, "people">, memberId: string) => personOf(state, memberId).shape ?? memberId;
/** What a shape seed may be: short, and plain letters, digits, `-` and `_`. */
export const SHAPE_SEED = /^[\w-]{6,32}$/;
export const facePath = (memberId: string) => `/people/${memberId}/face`;
export const MY_FACE_PATH = "/people/me/face";

/**
 * The people colours, in the order a mix hands them out: whoever joins gets the first one nobody in the mix
 * has. Flat, and readable on true white; a colour always means a person, never a button or a status.
 * A colour stored by an older build that isn't in this list counts as not picked (the reducer drops it).
 */
export const AVATAR_COLORS = ["#BB3102", "#4B72B0", "#F5CC47", "#1C9063", "#E2702F", "#2B9A98", "#8C3A6B", "#EFA3B5"] as const;
/** The app's ink: text, the one main action, everything that isn't a person or a photo. */
export const INK = "#201D1D";
/** What is written on a person's colour: ink on the light ones (yellow, pink), white on the others. */
export const inkOn = (color: string) => (color === "#F5CC47" || color === "#EFA3B5" ? INK : "#FFFFFF");

/** Who is in the mix, as far as colours go: their id and when they joined (the kit's Member fits). */
export type ColorMember = { id: string; joinedAt?: number };

/**
 * Everyone's colour, the same on every device and from the state alone, so that nobody shares one by accident.
 * People are taken in the order they joined (ties by id). First, each keeps the colour they picked unless someone
 * who joined before them already holds it (two people who joined at the same moment and both took the first free
 * one: the earlier keeps it). Then everyone without one gets the first colour nobody holds. With more than eight
 * people colours repeat (the one held by the fewest, earliest in the list), and their shapes tell them apart.
 */
export function personColors(state: Pick<MixState, "colors">, members: readonly ColorMember[]): Map<string, string> {
  const order = [...members].sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, string>();
  const held = new Map<string, number>(AVATAR_COLORS.map((c) => [c, 0]));
  for (const m of order) {
    const picked = state.colors?.[m.id];
    if (picked && held.get(picked) === 0 && !out.has(m.id)) {
      out.set(m.id, picked);
      held.set(picked, 1);
    }
  }
  for (const m of order) {
    if (out.has(m.id)) continue;
    let best: string = AVATAR_COLORS[0];
    for (const c of AVATAR_COLORS) if (held.get(c)! < held.get(best)!) best = c;
    out.set(m.id, best);
    held.set(best, held.get(best)! + 1);
  }
  return out;
}

/** The colours nobody but `memberId` holds right now: what a person may change to. Empty when all are held. */
export function freeColors(state: Pick<MixState, "colors">, members: readonly ColorMember[], memberId?: string): string[] {
  const all = personColors(state, members);
  const taken = new Set([...all].filter(([id]) => id !== memberId).map(([, c]) => c));
  return AVATAR_COLORS.filter((c) => !taken.has(c));
}

/**
 * A person's colour. With `members` (everyone in the mix), as `personColors` resolves it; without, the one they
 * picked, or one that stays the same for their id.
 */
export function colorOf(state: Pick<MixState, "colors">, memberId: string, members?: readonly ColorMember[]): string {
  if (members?.some((m) => m.id === memberId)) return personColors(state, members).get(memberId)!;
  const picked = state.colors?.[memberId];
  if (picked && (AVATAR_COLORS as readonly string[]).includes(picked)) return picked;
  let h = 0;
  for (let i = 0; i < memberId.length; i++) h = (h * 31 + memberId.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

/** Has the show started? Before it has, each person sees only their own photos. */
export const isOpen = (state: Pick<MixState, "openedAt">) => state.openedAt !== undefined;

/** May this member see this photo's picture now? */
export const canSee = (state: MixState, photo: Pick<Photo, "by">, memberId: string | undefined) => isOpen(state) || (!!memberId && photo.by === memberId);

interface PhotoBody {
  id?: unknown;
  title?: unknown;
  place?: unknown;
  lat?: unknown;
  lon?: unknown;
  takenAt?: unknown;
  w?: unknown;
  h?: unknown;
  clip?: unknown;
  show?: unknown;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || undefined : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
function clampInt(v: unknown, min: number, max: number, fallback: number) {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
}

const unit = (v: unknown) => (num(v) === undefined ? undefined : Math.min(1, Math.max(0, v as number)));

/** A video's facts as this build understands them; undefined when it isn't one. */
function readClip(v: unknown): Clip | undefined {
  const c = (v ?? {}) as Partial<Clip>;
  if (!(num(c.secs)! > 0) || typeof c.type !== "string") return undefined;
  return { secs: c.secs!, type: c.type };
}

/** The uploader's wishes, cleaned: unknown keys dropped, numbers kept in range. Undefined when nothing is left. */
export function readShowPrefs(v: unknown): ShowPrefs | undefined {
  if (!v || typeof v !== "object") return undefined;
  const p = v as Record<string, unknown>;
  const out: ShowPrefs = {};
  if (p.fit === "whole" || p.fit === "fill") out.fit = p.fit;
  if (unit(p.fx) !== undefined && unit(p.fy) !== undefined) (out.fx = unit(p.fx)), (out.fy = unit(p.fy));
  if (num(p.secs) !== undefined) out.secs = Math.min(SLIDE_SECONDS_MAX, Math.max(SLIDE_SECONDS_MIN, p.secs as number));
  if (typeof p.sound === "boolean") out.sound = p.sound;
  if (num(p.from) !== undefined && (p.from as number) >= 0) out.from = p.from as number;
  if (num(p.to) !== undefined && (p.to as number) > (out.from ?? 0)) out.to = p.to as number;
  return Object.keys(out).length ? out : undefined;
}

/** The fields a person sets on a photo, cleaned. A key that is present but empty or null clears the field. */
function details(b: PhotoBody): Partial<Pick<Photo, "title" | "place" | "lat" | "lon" | "takenAt" | "show">> {
  const out: Record<string, unknown> = {};
  if ("title" in b) out.title = text(b.title, TITLE_MAX);
  if ("place" in b) out.place = text(b.place, PLACE_MAX);
  if ("lat" in b || "lon" in b) {
    // A position is both numbers or nothing, and never finer than `roundPosition`.
    const at = num(b.lat) !== undefined && num(b.lon) !== undefined ? roundPosition(b.lat as number, b.lon as number) : undefined;
    out.lat = at?.lat;
    out.lon = at?.lon;
  }
  if ("takenAt" in b) out.takenAt = num(b.takenAt);
  if ("show" in b) out.show = readShowPrefs(b.show);
  return out;
}

export const mixReducer = {
  initial: { photos: [] } as MixState,
  apply(state: MixState, op: Op): MixState {
    // Skip versions and kinds this build doesn't know: a newer client may have written them.
    if ((op.v ?? 1) !== 1) return state;
    const b = (op.body ?? {}) as PhotoBody;
    switch (op.kind) {
      case "photo.add": {
        if (state.photos.some((p) => p.id === op.id)) return state;
        const clip = readClip(b.clip);
        const photo: Photo = { id: op.id, by: op.author ?? "", w: num(b.w) ?? 0, h: num(b.h) ?? 0, addedAt: op.at, ...details(b), ...(clip ? { clip } : {}) };
        return { ...state, photos: [...state.photos, photo] };
      }
      case "photo.edit":
        return { ...state, photos: state.photos.map((p) => (p.id === b.id ? { ...p, ...details(b) } : p)) };
      case "photo.remove":
        return { ...state, photos: state.photos.filter((p) => p.id !== b.id) };
      case "show.open":
        return isOpen(state) ? state : { ...state, openedAt: op.at, ...(op.author ? { openedBy: op.author } : {}) };
      case "show.order": {
        const order = (op.body as { order?: unknown } | null)?.order;
        if (!(SHOW_ORDERS as readonly unknown[]).includes(order)) return state;
        if (order === "date") {
          const { order: _was, ...rest } = state;
          return rest;
        }
        return { ...state, order: order as ShowOrder };
      }
      case "person.color": {
        const { color, shape } = (op.body ?? {}) as { color?: unknown; shape?: unknown };
        if (!op.author || !(AVATAR_COLORS as readonly unknown[]).includes(color)) return state;
        const next = { ...state, colors: { ...state.colors, [op.author]: color as string } };
        // A shape is kept once: the first one that comes is theirs for good.
        const was = personOf(state, op.author);
        if (typeof shape === "string" && SHAPE_SEED.test(shape) && !was.shape) next.people = { ...state.people, [op.author]: { ...was, shape } };
        return next;
      }
      case "person.hello":
      case "person.done":
      case "person.face": {
        if (!op.author) return state;
        const body = (op.body ?? {}) as { text?: unknown; done?: unknown; at?: unknown };
        const was = personOf(state, op.author);
        const now: Person = { ...was };
        if (op.kind === "person.hello") {
          const hello = text(body.text, GREETING_MAX);
          if (hello) now.hello = hello;
          else delete now.hello;
        } else if (op.kind === "person.done") {
          if (body.done === true) now.done = true;
          else delete now.done;
        } else {
          const at = num(body.at);
          if (at && at > 0) now.face = at;
          else delete now.face;
        }
        return { ...state, people: { ...state.people, [op.author]: now } };
      }
      default:
        return state;
    }
  },
};

// ---- Rules (the server's, and the app's to say why before it asks) ----

/** What the server knows that an op alone doesn't say. */
export interface RuleContext {
  /** Who added an earlier photo; undefined when there is no such photo (any more). */
  photoOwner(photoId: string): string | undefined;
  /** How many photos this member has in the mix now. */
  photoCount(memberId: string): number;
  /** Are both picture files of this photo (`full` and `thumb`) on the server, uploaded by this member? */
  hasFiles(photoId: string, memberId: string): boolean;
  /** Is this photo's video file on the server, whole, uploaded by this member? */
  hasClip(photoId: string, memberId: string): boolean;
  /** How many videos this member has in the mix now. */
  clipCount(memberId: string): number;
  /** Is this member's picture of themselves on the server? */
  hasFace(memberId: string): boolean;
  perPerson: number;
}

const validDetails = (b: PhotoBody): true | string => {
  if (b.title != null && (typeof b.title !== "string" || b.title.length > TITLE_MAX * 2)) return "that title is too long";
  if (b.place != null && (typeof b.place !== "string" || b.place.length > PLACE_MAX * 2)) return "that place is too long";
  if (b.lat != null && (num(b.lat) === undefined || Math.abs(b.lat as number) > 90)) return "that isn't a place on the map";
  if (b.lon != null && (num(b.lon) === undefined || Math.abs(b.lon as number) > 180)) return "that isn't a place on the map";
  if ((b.lat == null) !== (b.lon == null)) return "that isn't a place on the map";
  if (b.takenAt != null && num(b.takenAt) === undefined) return "that isn't a date";
  if (b.show != null && (typeof b.show !== "object" || JSON.stringify(b.show).length > 400)) return "those settings aren't right";
  return true;
};

/** Editors add photos up to the mix's limit and change or remove their own; admins remove any. */
export function canApply(op: Op, author: Member, ctx: RuleContext): boolean | string {
  if ((op.v ?? 1) !== 1) return "unknown op version; update the app";
  if (RANK[author.role] < RANK.editor) return false;
  const b = (op.body ?? {}) as PhotoBody;
  switch (op.kind) {
    case "photo.add": {
      const ok = validDetails(b);
      if (ok !== true) return ok;
      if (!(num(b.w)! > 0 && num(b.h)! > 0)) return "a photo needs its size";
      if (ctx.photoCount(author.id) >= ctx.perPerson) return `you've added all ${ctx.perPerson} of your photos`;
      if (!ctx.hasFiles(op.id, author.id)) return "the photo didn't finish uploading; add it again";
      if (b.clip != null) {
        const clip = readClip(b.clip);
        if (!clip || !(CLIP_TYPES as readonly string[]).includes(clip.type)) return "that kind of video doesn't work here";
        if (clip.secs > CLIP_MAX_SECONDS + 1) return `a video can be ${CLIP_MAX_SECONDS} seconds at most`;
        if (ctx.clipCount(author.id) >= CLIPS_PER_PERSON) return `you've added all ${CLIPS_PER_PERSON} of your videos`;
        if (!ctx.hasClip(op.id, author.id)) return "the video didn't finish uploading; add it again";
      }
      return true;
    }
    case "photo.edit": {
      if (typeof b.id !== "string" || ctx.photoOwner(b.id) === undefined) return "that photo is gone";
      if (ctx.photoOwner(b.id) !== author.id) return "you can only change your own photos";
      return validDetails(b);
    }
    case "photo.remove": {
      if (typeof b.id !== "string" || ctx.photoOwner(b.id) === undefined) return "that photo is gone";
      return RANK[author.role] >= RANK.admin || ctx.photoOwner(b.id) === author.id || "you can only remove your own photos";
    }
    case "show.open":
      return RANK[author.role] >= RANK.admin || "only whoever made the mix can start the show";
    case "show.order":
      if (!(SHOW_ORDERS as readonly unknown[]).includes((op.body as { order?: unknown } | null)?.order)) return "that isn't an order the show knows";
      return RANK[author.role] >= RANK.admin || "only whoever can start the show can change its order";
    case "person.color": {
      const { color, shape } = (op.body ?? {}) as { color?: unknown; shape?: unknown };
      if (shape != null && (typeof shape !== "string" || !SHAPE_SEED.test(shape))) return "that shape isn't right";
      return (AVATAR_COLORS as readonly unknown[]).includes(color) || "pick one of the colours";
    }
    case "person.hello": {
      const t = (op.body as { text?: unknown } | null)?.text;
      return (typeof t === "string" && t.length <= GREETING_MAX * 2) || "that greeting is too long";
    }
    case "person.done":
      return typeof (op.body as { done?: unknown } | null)?.done === "boolean" || "that isn't a yes or a no";
    case "person.face": {
      const at = num((op.body as { at?: unknown } | null)?.at);
      if (at === undefined || at < 0) return "that isn't a picture";
      return at === 0 || ctx.hasFace(author.id) || "the picture didn't finish uploading; add it again";
    }
    default:
      return "unknown op kind; update the app";
  }
}

// ---- Reading the state ----

export const photosOf = (state: MixState, memberId: string) => state.photos.filter((p) => p.by === memberId);
export const leftFor = (state: MixState, memberId: string, perPerson: number) => Math.max(0, perPerson - photosOf(state, memberId).length);

export const clipsOf = (state: MixState, memberId: string) => state.photos.filter((p) => p.by === memberId && p.clip);
export const clipsLeftFor = (state: MixState, memberId: string) => Math.max(0, CLIPS_PER_PERSON - clipsOf(state, memberId).length);

/**
 * The show's order. By date (the default): by when each was taken; photos without a date keep the order they were
 * added in, after the dated ones of the same day they were added. Mixed: `mixedOrder`, seeded with `seed` (the
 * mix's id), so every device and every reload gets the same.
 */
export function inShowOrder(photos: readonly Photo[], order: ShowOrder = "date", seed = ""): Photo[] {
  const byDate = photos
    .map((p, i) => ({ p, i, t: p.takenAt ?? p.addedAt }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.p);
  return order === "mixed" ? mixedOrder(byDate, seed) : byDate;
}

/** A number in [0, 1) from a string, the same everywhere. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/**
 * Shuffled, so that two in a row come from different people wherever that can be, and spread as evenly as it can
 * be where it can't (one person brought most of them). Each person's photos are shuffled and spaced evenly over the
 * whole show, at an offset of their own; then, while it is still possible, the next one is never by the person
 * before. Pure and seeded: the same `items` and `seed` give the same order on every device.
 */
export function mixedOrder<T extends { id: string; by: string }>(items: readonly T[], seed: string): T[] {
  const groups = new Map<string, T[]>();
  for (const it of items) groups.set(it.by, [...(groups.get(it.by) ?? []), it]);
  // Every photo gets a place in [0, 1): its person's offset plus an even step, its own order shuffled.
  const placed: { it: T; at: number; tie: number }[] = [];
  for (const [by, list] of groups) {
    const offset = hash01(`${seed}:person:${by}`);
    const shuffled = list.map((it) => ({ it, k: hash01(`${seed}:photo:${it.id}`) })).sort((a, b) => a.k - b.k || (a.it.id < b.it.id ? -1 : 1));
    shuffled.forEach(({ it, k }, j) => placed.push({ it, at: (j + offset) / list.length, tie: k }));
  }
  placed.sort((a, b) => a.at - b.at || a.tie - b.tie);
  const left = new Map<string, number>([...groups].map(([by, l]) => [by, l.length]));
  /** Can what is left still be laid out with no two in a row by one person, when the one before is by `last`? */
  const can = (rest: number, last: string | undefined) => {
    let most = 0;
    for (const n of left.values()) most = Math.max(most, n);
    if (most * 2 > rest + 1) return false;
    // As many as fit only when they take every other place from the first: then the first can't be theirs again.
    return !(last !== undefined && most * 2 === rest + 1 && left.get(last) === most);
  };
  const out: T[] = [];
  const queue = placed.map((p) => p.it);
  if (!can(queue.length, undefined)) return queue;
  while (queue.length) {
    const last = out[out.length - 1]?.by;
    let k = queue.findIndex((it) => {
      if (it.by === last) return false;
      left.set(it.by, left.get(it.by)! - 1);
      const ok = can(queue.length - 1, it.by);
      left.set(it.by, left.get(it.by)! + 1);
      return ok;
    });
    if (k < 0) k = 0;
    const [it] = queue.splice(k, 1);
    left.set(it!.by, left.get(it!.by)! - 1);
    out.push(it!);
  }
  return out;
}

// ---- Routes and live messages ----

export type PhotoSize = "full" | "thumb";
export const photoPath = (photoId: string, size: PhotoSize) => `/photos/${photoId}/${size}`;
export const clipPath = (photoId: string) => `/photos/${photoId}/clip`;
export const LIVE_PATH = "/live";
export const STATUS_PATH = "/status";

/** What a presenter tells everyone who's watching. Never stored. */
export interface LiveState {
  /** Index into the show's slides; -1 is the title card; `slides.length` and above are the closing screens in order (every photo as a tiling, the map, the end card). */
  slide: number;
  /** The photo on that slide, so a device whose list differs still lands on the same picture. */
  photoId?: string;
  /** The show moves on by itself right now (it has started, and it plays by itself). False: it waits for a press. */
  playing: boolean;
  /** The presenter's switch "plays by itself", which may be on before the show has started. Left out: as `playing`. */
  auto?: boolean;
  /** The show has started: past the opening that waits for the first press. Left out: anything but that opening. */
  started?: boolean;
  /** How many times the video on this slide was played again. Left out: 0. */
  round?: number;
  /**
   * A step inside that slide. On the title card (-1): which person of the opening is on, counting from 0;
   * left out, the title itself. Any device may leave it out; a follower then lands on the slide's start.
   */
  sub?: number;
}

/** As it arrives from the space (`client.onAppMessage`). */
export interface LiveMessage extends LiveState {
  t: "live";
  /** Member id of the presenter. */
  by: string;
  at: number;
}

/** Sent by the space to everyone connected whenever a big screen connects or goes: how many are watching now. Never stored. */
export interface ScreensMessage {
  t: "screens";
  n: number;
}

export const isScreensMessage = (data: unknown): data is ScreensMessage => !!data && typeof data === "object" && (data as { t?: unknown }).t === "screens" && typeof (data as { n?: unknown }).n === "number";

export const isLiveMessage = (data: unknown): data is LiveMessage => !!data && typeof data === "object" && (data as { t?: unknown }).t === "live" && typeof (data as { slide?: unknown }).slide === "number";

export interface MixStatus {
  /** Has the show started? */
  open: boolean;
  /** How many big screens (devices that only watch, through a view link) are connected right now. */
  screens: number;
  expiresAt?: number;
  perPerson: number;
  /** Photos per member id. */
  counts: Record<string, number>;
  /** Bytes of photos the mix holds on the server. */
  bytes: number;
  /**
   * The largest video the mix takes right now, in bytes: what is left once everyone in it has room for all the
   * photos they may still add (PHOTOS FIRST). 0: no more videos, photos still fit. Missing from an older server.
   */
  videoRoom?: number;
  /** For a member who may add photos: does one more of theirs, at the largest size, still fit? False: the mix is full for them (they came in after it filled up). */
  photosFit?: boolean;
}
