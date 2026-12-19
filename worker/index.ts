// Memory Mix's server. Patterns (subclass shape, app tables, routes) follow
// opencostsplit/worker/index.ts; the contract is src/core/mix.ts.
import { handleSpacesApi, SPACE_DEFAULTS, SpaceDO, type ApplyContext, type KitEnv, type Requester, type SpaceConfig } from "spaces-kit/server";
import { RANK, type Member, type MemberAuth, type Op, type SpaceInfo } from "spaces-kit/protocol";
import { handlePairApi, type PairEnv } from "./pair";
import { canApply, checkMixInfo, CLIP_MAX_BYTES, CLIP_TYPES, CLIPS_PER_PERSON, FACE_MAX_BYTES, FULL_MAX_BYTES, IMAGE_TYPES, MAX_PEOPLE, MIX_MAX_BYTES, MIX_MAX_OP_BYTES, MIX_MAX_OPS, PHOTO_MAX_BYTES, PLAN_BYTES_PER_MIX, readMixInfo, ROOM_FOR_THE_REST, THUMB_MAX_BYTES, type LiveState, type MixStatus, type RuleContext, type ScreensMessage } from "../src/core/mix";

export { TvSlot } from "./pair";

interface Env extends KitEnv, PairEnv {
  SPACE: DurableObjectNamespace<MemoryMix>;
  ASSETS: Fetcher;
}

/**
 * The kit's size cap (`maxBytes`) is MIX_MAX_BYTES (src/core/mix.ts, "Room"): 95% of what the plan lets one
 * Durable Object store, PLAN_BYTES_PER_MIX, the one number to change for another plan (1 GB on Workers Free,
 * 10 GB on Paid). The kit measures it on the whole database, photos included, and a full space takes no photo, no
 * show, no new person, no new name and no TV link (spaces-kit 1.1.0). So uploads are refused first, in the mix's
 * own words, ROOM_FOR_THE_REST below it (`noRoomFor`): that is the longest log the mix allows (MIX_MAX_OPS ×
 * MIX_MAX_OP_BYTES and the row around each) and room for people, keys and links. People who leave keep their photos
 * in the mix, so 30 people's limits alone don't bound it; the cap does.
 *
 * PHOTOS FIRST. A video is taken only if, after it, everyone in the mix still has room for every photo they may
 * still add at the largest size (`heldForPhotos`); videos share what is left, first come, first served.
 * docs/cloudflare-free-plan.md has the plan's limits and the sums.
 */

/** An upload that hasn't become a photo after this long is dropped. */
export const ORPHAN_AFTER_MS = 60 * 60 * 1000;
/** A video is kept in pieces of this many bytes: one SQLite row holds at most 2 MB. */
export const CLIP_PIECE_BYTES = 1024 * 1024;
const CACHE = "private, max-age=31536000, immutable";
/** Anything refused, or that may change: never kept by a browser or anything in between. */
const NO_STORE = "no-store";

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": NO_STORE, ...headers } });
const err = (status: number, error: string, code?: string) => json(code ? { error, code } : { error }, status);
/** A photo that exists but isn't the asker's to see before the show (contract: "SECRET UNTIL THE SHOW"). */
const notOpen = () => err(403, "the show hasn't started yet", "not-open");

export class MemoryMix extends SpaceDO<Env> {
  protected override readonly config: SpaceConfig = {
    ...SPACE_DEFAULTS,
    // Only whoever made the mix, and those they let start the show (admins), bring people in: invite links, view
    // links (a TV) and claim links. Friends who were invited don't invite again. Moving your own mix to a new phone
    // is a device link, which the kit lets everyone make. A link someone made while they still could stops working
    // when they can't any more: the kit checks its maker each time it's used (spaces-kit 1.1.0, `linkStatus`).
    inviteRole: "admin",
    maxMembers: MAX_PEOPLE,
    maxBytes: MIX_MAX_BYTES,
    maxOps: MIX_MAX_OPS,
    maxOpBytes: MIX_MAX_OP_BYTES,
    // The big screen is a view link: it shows whose photo each one is, so a watcher gets the names too.
    viewersSeeMembers: true,
    // The mix's own end date (info.expiresAt) deletes it, so the kit's "unused" rule is off: the space
    // has one alarm, and it's the mix's. See alarm() below.
    deleteUnusedAfterMs: false,
  };

  protected override migrations() {
    return [
      `CREATE TABLE mix_files (photo_id TEXT NOT NULL, size TEXT NOT NULL, by TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (photo_id, size))`,
      `CREATE TABLE mix_photos (id TEXT PRIMARY KEY, by TEXT NOT NULL)`,
      // Round 2: videos, in pieces. `whole` is set only once the upload stream ended cleanly.
      `CREATE TABLE mix_clips (photo_id TEXT PRIMARY KEY, by TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, whole INTEGER NOT NULL, at INTEGER NOT NULL)`,
      `CREATE TABLE mix_clip_pieces (photo_id TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (photo_id, n))`,
      `ALTER TABLE mix_photos ADD COLUMN clip INTEGER NOT NULL DEFAULT 0`,
      // Round 3: the show. One row once `show.open` is in the log; the log stays the truth, this mirrors it
      // so every GET can ask cheaply. Filled from the log too, for a mix that took the op before this ran.
      `CREATE TABLE mix_show (one INTEGER PRIMARY KEY CHECK (one = 1), opened_at INTEGER NOT NULL, by TEXT NOT NULL);
       INSERT OR IGNORE INTO mix_show (one, opened_at, by) SELECT 1, at, author FROM kit_ops WHERE kind = 'show.open' AND v = 1 ORDER BY seq LIMIT 1`,
      // Round 4: people. A person's picture of themselves, one row each (at most FACE_MAX_BYTES).
      `CREATE TABLE mix_faces (member_id TEXT PRIMARY KEY, type TEXT NOT NULL, bytes INTEGER NOT NULL, data BLOB NOT NULL, etag TEXT NOT NULL, at INTEGER NOT NULL)`,
    ];
  }

  // ---- Expiry ----

  private mixEnd(): number | undefined {
    return readMixInfo(this.space().info).expiresAt;
  }

  private expired(now = Date.now()) {
    const end = this.mixEnd();
    return end !== undefined && now >= end;
  }

  /**
   * KIT GAP: `wipe()` is private and `alarm()` belongs to the kit ("don't override"). A subclass has no
   * public way to delete its space with the kit's tombstone. Least-bad: with `deleteUnusedAfterMs: false`
   * the kit never uses the alarm, so we own it, and call the private `wipe()` (TS-private only; it's there at run time).
   */
  private async expire() {
    await (this as unknown as { wipe(why?: string): Promise<void> }).wipe();
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void this.keepAlarm();
  }

  override async join(...args: Parameters<SpaceDO<Env>["join"]>) {
    const result = await super.join(...args);
    await this.keepAlarm();
    return result;
  }

  private async arm() {
    const end = this.mixEnd();
    if (end !== undefined) await this.ctx.storage.setAlarm(end);
  }

  /**
   * KIT GAP: the kit reads `this.config` in its constructor, before this class's own `config` exists, so its
   * "unused" rule is on whenever a mix wakes: a mix nobody has joined yet gets the kit's 30-day alarm in place of
   * its end date's, and the first friend to join has the kit drop the alarm altogether. The mix then had no alarm,
   * and its photos stayed on the server past the end date until someone opened it. So whenever a mix wakes (the
   * constructor) and after everything that can have the kit drop the alarm (a join, an op), it is put back on the
   * end date.
   */
  private async keepAlarm() {
    if (!this.isCreated()) return;
    const end = this.mixEnd();
    if (end !== undefined && (await this.ctx.storage.getAlarm()) !== end) await this.ctx.storage.setAlarm(end);
  }

  override async init(spaceId: string, owner: MemberAuth & { name: string }, title: string, info: SpaceInfo = {}) {
    const ok = checkMixInfo(info, Date.now());
    // An existing space answers as the kit does (a create sent twice); only a new one is checked.
    if (ok !== true && !this.isCreated()) return { ok: false as const, error: ok, status: 400 };
    const result = await super.init(spaceId, owner, title, info);
    if (result.ok && result.created) await this.arm();
    return result;
  }

  private isCreated() {
    return this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kit_meta'").toArray().length > 0;
  }

  override async alarm() {
    if (!this.isCreated()) return;
    const end = this.mixEnd();
    if (end === undefined) return;
    if (Date.now() < end) return void (await this.ctx.storage.setAlarm(end));
    await this.expire();
  }

  override async fetch(request: Request): Promise<Response> {
    // A late alarm mustn't let anyone see the photos: past the end date, the mix goes now.
    if (this.isCreated() && this.expired()) await this.expire();
    const response = await super.fetch(request);
    await this.keepAlarm();
    // KIT GAP: the kit has no hook for a socket opening. A 101 is one; if it came through a view link
    // the number of screens just changed.
    if (response.status === 101) this.screensChanged();
    return response;
  }

  // ---- Screens: devices that only watch, through a view link ----

  /**
   * KIT GAP: whether a socket is a view link's is only in the kit's private attachment
   * (`{ viewLink }` vs `{ memberId }`, set in SpaceDO.fetch). Read here as the kit writes it.
   */
  private screens(leaving?: WebSocket) {
    let n = 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue;
      const a = ws.deserializeAttachment() as { viewLink?: unknown } | null;
      if (a && typeof a === "object" && "viewLink" in a) n++;
    }
    return n;
  }

  /** Tells everyone connected how many screens there are now. Sent on every view socket coming or going, stored nowhere. */
  private screensChanged(leaving?: WebSocket) {
    if (leaving) {
      const a = leaving.deserializeAttachment() as { viewLink?: unknown } | null;
      if (!(a && typeof a === "object" && "viewLink" in a)) return;
    }
    // KIT GAP: not `this.broadcast`: it sends to every socket the runtime still lists, and inside
    // webSocketClose that can include the one that is closing, where send() throws and the loop stops.
    // The same envelope as broadcast (`{ t: "app", data }`), sent here socket by socket.
    const text = JSON.stringify({ t: "app", data: { t: "screens", n: this.screens(leaving) } satisfies ScreensMessage });
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue;
      try {
        ws.send(text);
      } catch {
        // Closing too.
      }
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string) {
    await super.webSocketClose(ws, code, reason);
    this.screensChanged(ws);
  }

  override async webSocketError(ws: WebSocket) {
    this.screensChanged(ws);
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (this.isCreated() && this.expired()) return this.expire();
    await super.webSocketMessage(ws, data);
    await this.keepAlarm();
  }

  protected override canApplySystem(op: Op, ctx: ApplyContext): boolean | string {
    if (op.kind === "member.remove") {
      // KIT GAP: the kit calls nothing after its own ops are applied (onApplied is for app ops only), and
      // canApplySystem runs before the kit's own checks, so the removal may still be refused. Least-bad:
      // look again once this transaction is over, and drop the picture only if they really are gone.
      // getFace() also refuses a picture of someone not present, so nothing leaks if this is missed.
      const memberId = String((op.body as { memberId?: unknown } | null)?.memberId ?? "");
      queueMicrotask(() => this.dropFaceIfGone(memberId));
      return true;
    }
    if (op.kind !== "space.info") return true;
    const created = Number(this.sql.exec<{ value: string }>("SELECT value FROM kit_meta WHERE key = 'createdAt'").toArray()[0]?.value) || Date.now();
    return checkMixInfo((op.body as { info?: unknown } | undefined)?.info, created);
  }

  protected override onApplied(op: Op & { seq: number; author: string }) {
    const b = (op.body ?? {}) as { id?: unknown; clip?: unknown };
    if (op.kind === "photo.add") {
      const clip = b.clip != null ? 1 : 0;
      this.sql.exec("INSERT OR IGNORE INTO mix_photos (id, by, clip) VALUES (?, ?, ?)", op.id, op.author, clip);
      // A video uploaded for what became a plain photo would never be shown: drop it now.
      if (!clip) this.dropClip(op.id);
    }
    if (op.kind === "photo.remove" && typeof b.id === "string") {
      this.sql.exec("DELETE FROM mix_photos WHERE id = ?", b.id);
      this.sql.exec("DELETE FROM mix_files WHERE photo_id = ?", b.id);
      this.dropClip(b.id);
    }
    if (op.kind === "person.face") {
      const at = Number((op.body as { at?: unknown } | null)?.at);
      // The log says they have no picture any more: the stored one goes too.
      if (!(at > 0)) this.sql.exec("DELETE FROM mix_faces WHERE member_id = ?", op.author);
    }
    if (op.kind === "show.open") this.sql.exec("INSERT OR IGNORE INTO mix_show (one, opened_at, by) VALUES (1, ?, ?)", op.at, op.author);
    if (op.kind === "space.info") {
      // The end date may have moved.
      const end = this.mixEnd();
      if (end !== undefined) void this.ctx.storage.setAlarm(end);
    }
  }

  // ---- Rules ----

  private isOpen() {
    return this.sql.exec("SELECT 1 FROM mix_show").toArray().length > 0;
  }

  /**
   * Who may have a photo's files: its uploader always; once the show is open, every member and watcher.
   * `by` is whoever uploaded the file. Undefined: hand it over; otherwise the refusal.
   */
  private refuseSight(id: string, by: string, me: Member | undefined, missing: string): Response | undefined {
    if (by === me?.id) return undefined;
    // An upload that isn't a photo yet is its uploader's alone, show or not.
    if (this.ruleContext().photoOwner(id) === undefined) return err(404, missing);
    return this.isOpen() ? undefined : notOpen();
  }

  private ruleContext(): RuleContext {
    return {
      photoOwner: (id) => this.sql.exec<{ by: string }>("SELECT by FROM mix_photos WHERE id = ?", id).toArray()[0]?.by,
      photoCount: (m) => this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mix_photos WHERE by = ?", m).one().n,
      hasFiles: (id, m) => this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mix_files WHERE photo_id = ? AND by = ?", id, m).one().n === 2,
      hasClip: (id, m) => this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mix_clips WHERE photo_id = ? AND by = ? AND whole = 1", id, m).one().n === 1,
      clipCount: (m) => this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mix_photos WHERE by = ? AND clip = 1", m).one().n,
      perPerson: readMixInfo(this.space().info).perPerson,
      hasFace: (m) => this.sql.exec("SELECT 1 FROM mix_faces WHERE member_id = ?", m).toArray().length > 0,
    };
  }

  protected canApply(op: Op, ctx: ApplyContext) {
    if (this.expired()) return "this mix has ended";
    return canApply(op, ctx.author, this.ruleContext());
  }

  // ---- Routes ----

  private sweep(now = Date.now()) {
    this.sql.exec("DELETE FROM mix_files WHERE at < ? AND photo_id NOT IN (SELECT id FROM mix_photos)", now - ORPHAN_AFTER_MS);
    for (const r of this.sql.exec<{ photo_id: string }>("SELECT photo_id FROM mix_clips WHERE at < ? AND photo_id NOT IN (SELECT id FROM mix_photos)", now - ORPHAN_AFTER_MS).toArray())
      this.dropClip(r.photo_id);
  }

  private dropClip(id: string) {
    this.sql.exec("DELETE FROM mix_clip_pieces WHERE photo_id = ?", id);
    this.sql.exec("DELETE FROM mix_clips WHERE photo_id = ?", id);
  }

  /** Who uploaded anything (pictures or video) under this photo id that isn't a photo yet. */
  private uploaderOf(id: string): string | undefined {
    return (
      this.sql.exec<{ by: string }>("SELECT by FROM mix_files WHERE photo_id = ? LIMIT 1", id).toArray()[0]?.by ??
      this.sql.exec<{ by: string }>("SELECT by FROM mix_clips WHERE photo_id = ?", id).toArray()[0]?.by
    );
  }

  /** Upload ids of this member's that aren't a photo yet, pictures or video. */
  private pendingCount(me: string) {
    return this.sql.exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM (SELECT photo_id FROM mix_files WHERE by = ? UNION SELECT photo_id FROM mix_clips WHERE by = ?) WHERE photo_id NOT IN (SELECT id FROM mix_photos)",
      me, me,
    ).one().n;
  }

  /**
   * An upload of this many bytes would leave less than ROOM_FOR_THE_REST under the kit's cap, or would take room
   * held for others' photos (`held`, see heldForPhotos): refused, so the cap never stops the show, a link or a join,
   * and nobody's photos are crowded out.
   */
  private noRoomFor(bytes: number, held = 0): Response | undefined {
    if (this.sql.databaseSize + bytes + held <= this.config.maxBytes - ROOM_FOR_THE_REST) return undefined;
    return err(403, "this mix has no room for more photos", "full");
  }

  /**
   * PHOTOS FIRST: the room held back for everyone in the mix (people added by name too) who may add photos: each
   * photo they may still add at the largest size (PHOTO_MAX_BYTES), and a picture of themselves if they have none.
   * Uploads not yet a photo count as still to come, so their bytes are counted twice: on the safe side.
   * `before`: only the people who came into the mix before this one. A photo may use its own person's held room and
   * room held for those who came later, never room held for those who were there first: so whoever was in the mix
   * when there was room for them keeps it, and a newcomer to a mix that filled up (people who leave keep their
   * photos in it) is the one who finds it full.
   */
  private heldForPhotos(before?: string): number {
    const perPerson = readMixInfo(this.space().info).perPerson;
    let held = 0;
    // One pass over the photos (rows read count against the plan's daily allowance), not one per person.
    const rows = this.sql.exec<{ id: string; role: string; n: number | null; face: string | null }>(
      `SELECT m.id, m.role, p.n, f.member_id AS face FROM kit_members m
       LEFT JOIN (SELECT by, COUNT(*) AS n FROM mix_photos GROUP BY by) p ON p.by = m.id
       LEFT JOIN mix_faces f ON f.member_id = m.id
       WHERE m.status NOT IN ('left', 'removed') ORDER BY m.joined_at, m.rowid`,
    );
    for (const r of rows) {
      if (r.id === before) break;
      if (!(r.role in RANK) || RANK[r.role as Member["role"]] < RANK.editor) continue;
      held += Math.max(0, perPerson - (r.n ?? 0)) * PHOTO_MAX_BYTES + (r.face ? 0 : FACE_MAX_BYTES);
    }
    return held;
  }

  /** The largest video the mix takes now: what is under the uploads' line once every photo still to come has its room. */
  private videoRoom(held = this.heldForPhotos()): number {
    return Math.max(0, this.config.maxBytes - ROOM_FOR_THE_REST - this.sql.databaseSize - held);
  }

  private noVideoRoom = () => err(403, "there's no more room for videos in this mix; photos still fit", "no-video-room");

  /** Checks shared by every upload under a photo id: whose it is, and the per-person photo quota. */
  private claim(me: Member, id: string): Response | undefined {
    this.sweep();
    const ctx = this.ruleContext();
    const owner = ctx.photoOwner(id);
    if (owner !== undefined) return err(403, owner === me.id ? "that photo is already in the mix" : "that photo is someone else's");
    const uploader = this.uploaderOf(id);
    if (uploader !== undefined && uploader !== me.id) return err(403, "that photo is someone else's");
    // Quota: photos in the mix plus uploads still on their way to becoming one.
    if (uploader === undefined && ctx.photoCount(me.id) + this.pendingCount(me.id) >= ctx.perPerson) return err(403, `you've added all ${ctx.perPerson} of your photos`);
    return undefined;
  }

  protected override async onRequest(request: Request, who: Requester, path: string): Promise<Response> {
    try {
      return await this.route(request, who, path);
    } catch (e) {
      return this.storageTrouble(e);
    }
  }

  /**
   * Cloudflare refused a read or a write the mix didn't expect to fail: the plan's storage for this object or for
   * the whole account is used up ("database or disk is full: SQLITE_FULL"), or the day's free allowance of rows or
   * requests is (Cloudflare: "may fail with an error", until 00:00 UTC). Every write here is one statement or
   * undone on failure, so nothing is left half written; the person gets a sentence, not a spinner.
   */
  private storageTrouble(e: unknown): Response {
    const message = String((e as Error | undefined)?.message ?? e);
    console.error("storage refused", message);
    if (/SQLITE_FULL|disk is full/i.test(message))
      return this.sql.databaseSize >= PLAN_BYTES_PER_MIX * 0.9 ? err(403, "this mix has no room for more photos", "full") : err(503, "the server is out of room", "server-full");
    if (/exceed|limit|quota|free tier|daily/i.test(message)) return err(503, "the server has done all it can for today", "today");
    return err(500, "something went wrong on the server; try again", "server");
  }

  private async route(request: Request, who: Requester, path: string): Promise<Response> {
    if (this.expired()) return err(410, "this mix has ended");
    const parts = path.split("/").filter(Boolean);
    const m = request.method;

    if (parts[0] === "photos" && parts[1] && parts.length <= 3) {
      const id = parts[1];
      const size = parts[2];
      if (size === "clip" && m === "GET") return this.getClip(request, id, who.member);
      if (size === "clip" && m === "PUT") return this.putClip(request, who.member, id);
      if (parts.length === 3 && size !== "full" && size !== "thumb") return err(404, "there's nothing here");
      if (m === "GET" && size) return this.getFile(id, size, who.member);
      if (m === "PUT" && size) return this.putFile(request, who.member, id, size);
      if (m === "DELETE" && !size) return this.discard(who.member, id);
      return err(404, "there's nothing here");
    }
    if (parts[0] === "people" && parts[1] && parts[2] === "face" && parts.length === 3) {
      if (parts[1] === "me" && m === "PUT") return this.putFace(request, who.member);
      if (parts[1] === "me" && m === "DELETE") return this.dropFace(who.member);
      if (m === "GET") return this.getFace(request, parts[1] === "me" ? (who.member?.id ?? "") : parts[1]);
      return err(404, "there's nothing here");
    }
    if (path === "/live" && m === "POST") return this.live(request, who.member);
    if (path === "/status" && m === "GET") return json(this.status(who.member));
    return err(404, "there's nothing here");
  }

  private getFile(id: string, size: string, me: Member | undefined) {
    const row = this.sql.exec<{ type: string; data: ArrayBuffer; by: string }>("SELECT type, data, by FROM mix_files WHERE photo_id = ? AND size = ?", id, size).toArray()[0];
    // An upload that isn't a photo yet is its uploader's alone.
    if (!row) return err(404, "that photo isn't here");
    const refused = this.refuseSight(id, row.by, me, "that photo isn't here");
    if (refused) return refused;
    return new Response(row.data as BodyInit, { headers: { "content-type": row.type, "cache-control": CACHE } });
  }

  private async putFile(request: Request, me: Member | undefined, id: string, size: string) {
    if (!me || RANK[me.role] < RANK.editor) return err(403, "you can only look at this mix");
    if (!/^[\w-]{1,64}$/.test(id)) return err(400, "that photo id doesn't look right");
    const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!(IMAGE_TYPES as readonly string[]).includes(type)) return err(415, "only JPEG or WebP photos, please");
    const max = size === "full" ? FULL_MAX_BYTES : THUMB_MAX_BYTES;
    const declared = Number(request.headers.get("content-length"));
    if (declared > max) return err(413, "that photo is too big");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > max) return err(413, "that photo is too big");
    if (bytes.byteLength === 0) return err(400, "that photo is empty");

    const refused = this.claim(me, id) ?? this.noRoomFor(bytes.byteLength, this.heldForPhotos(me.id));
    if (refused) return refused;
    // One statement: if Cloudflare refuses it, nothing of the photo is stored (storageTrouble says why).
    this.sql.exec(
      "INSERT INTO mix_files (photo_id, size, by, type, bytes, data, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(photo_id, size) DO UPDATE SET type = excluded.type, bytes = excluded.bytes, data = excluded.data, at = excluded.at",
      id, size, me.id, type, bytes.byteLength, bytes, Date.now(),
    );
    return json({ ok: true });
  }

  private discard(me: Member | undefined, id: string) {
    if (!me) return err(403, "you can only look at this mix");
    if (this.ruleContext().photoOwner(id) !== undefined) return err(400, "that photo is in the mix; remove it instead");
    const uploader = this.uploaderOf(id);
    if (uploader === undefined) return json({ ok: true });
    if (uploader !== me.id) return err(403, "that photo is someone else's");
    this.sql.exec("DELETE FROM mix_files WHERE photo_id = ?", id);
    this.dropClip(id);
    return json({ ok: true });
  }

  // ---- Videos ----

  private async putClip(request: Request, me: Member | undefined, id: string) {
    if (!me || RANK[me.role] < RANK.editor) return err(403, "you can only look at this mix");
    if (!/^[\w-]{1,64}$/.test(id)) return err(400, "that photo id doesn't look right");
    const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!(CLIP_TYPES as readonly string[]).includes(type)) return err(415, "only MP4, MOV or WebM videos, please");
    if (Number(request.headers.get("content-length")) > CLIP_MAX_BYTES) return err(413, "that video is too big");
    if (!request.body) return err(400, "that video is empty");

    const declared = Number(request.headers.get("content-length"));
    const expected = declared > 0 ? Math.min(declared, CLIP_MAX_BYTES) : CLIP_MAX_BYTES;
    const refused = this.claim(me, id) ?? this.noRoomFor(expected);
    if (refused) return refused;
    const pendingClips = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mix_clips WHERE by = ? AND photo_id != ? AND photo_id NOT IN (SELECT id FROM mix_photos)", me.id, id).one().n;
    if (this.ruleContext().clipCount(me.id) + pendingClips >= CLIPS_PER_PERSON) return err(403, `you've added all ${CLIPS_PER_PERSON} of your videos`);
    // PHOTOS FIRST. A video sent under this id before (replaced below) is still counted: on the safe side.
    const held = this.heldForPhotos();
    if (expected > this.videoRoom(held)) return this.noVideoRoom();
    /** Uploads may overlap (the object serves the next request while this one waits for bytes): checked again at every piece. */
    const line = this.config.maxBytes - ROOM_FOR_THE_REST - held;

    // A new upload under the same id replaces the old one (only possible before it's a photo: claim() checked).
    this.dropClip(id);
    this.sql.exec("INSERT INTO mix_clips (photo_id, by, type, bytes, whole, at) VALUES (?, ?, ?, 0, 0, ?)", id, me.id, type, Date.now());
    const buf = new Uint8Array(CLIP_PIECE_BYTES);
    let fill = 0;
    let n = 0;
    let total = 0;
    /** A piece goes in only while the mix still has room for everyone's photos after it. False: it didn't. */
    const flush = () => {
      if (!fill) return true;
      if (this.sql.databaseSize + fill > line) return false;
      this.sql.exec("INSERT INTO mix_clip_pieces (photo_id, n, data) VALUES (?, ?, ?)", id, n++, buf.slice(0, fill));
      fill = 0;
      return true;
    };
    /** Nothing of a refused video is kept. If even the delete is refused, its pieces stay `whole = 0`: never served, never a photo, swept later. */
    const drop = () => {
      try {
        this.dropClip(id);
      } catch (e) {
        console.error("couldn't drop a refused video", String(e));
      }
    };
    const reader = request.body.getReader();
    const stop = (r: Response) => {
      void reader.cancel().catch(() => {});
      drop();
      return r;
    };
    try {
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch {
          // The upload broke off: nothing of it counts.
          drop();
          return err(400, "the video didn't finish uploading; try again");
        }
        const { done, value } = chunk;
        if (done) break;
        total += value.byteLength;
        if (total > CLIP_MAX_BYTES) return stop(err(413, "that video is too big"));
        let at = 0;
        while (at < value.byteLength) {
          const take = Math.min(CLIP_PIECE_BYTES - fill, value.byteLength - at);
          buf.set(value.subarray(at, at + take), fill);
          fill += take;
          at += take;
          if (fill === CLIP_PIECE_BYTES && !flush()) return stop(this.noVideoRoom());
        }
      }
      if (!flush()) return stop(this.noVideoRoom());
    } catch (e) {
      // Cloudflare refused a piece (storage or the day's allowance): the video goes, and the person is told why.
      return stop(this.storageTrouble(e));
    }
    if (total === 0) {
      this.dropClip(id);
      return err(400, "that video is empty");
    }
    // Someone may have removed or replaced it while we were reading (another request under the same id).
    if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM mix_clip_pieces WHERE photo_id = ?", id).one().n !== n) {
      this.dropClip(id);
      return err(409, "that video changed while it was uploading; try again");
    }
    this.sql.exec("UPDATE mix_clips SET bytes = ?, whole = 1, at = ? WHERE photo_id = ?", total, Date.now(), id);
    return json({ ok: true, bytes: total });
  }

  private getClip(request: Request, id: string, me: Member | undefined) {
    const row = this.sql.exec<{ type: string; bytes: number; by: string }>("SELECT type, bytes, by FROM mix_clips WHERE photo_id = ? AND whole = 1", id).toArray()[0];
    if (!row) return err(404, "that video isn't here");
    // Checked before the Range header is read: a refused asker learns nothing of the video, not even its length.
    const refused = this.refuseSight(id, row.by, me, "that video isn't here");
    if (refused) return refused;
    const size = row.bytes;
    let start = 0;
    let end = size - 1;
    let status = 200;
    const headers: Record<string, string> = { "content-type": row.type, "cache-control": CACHE, "accept-ranges": "bytes" };
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range")?.trim() ?? "");
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(Number(range[2]), size - 1);
      } else start = Math.max(0, size - Number(range[2]));
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}`, "cache-control": NO_STORE } });
      status = 206;
      headers["content-range"] = `bytes ${start}-${end}/${size}`;
    }
    headers["content-length"] = String(end - start + 1);
    let n = Math.floor(start / CLIP_PIECE_BYTES);
    const last = Math.floor(end / CLIP_PIECE_BYTES);
    const sql = this.sql;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (n > last) return c.close();
        const piece = sql.exec<{ data: ArrayBuffer }>("SELECT data FROM mix_clip_pieces WHERE photo_id = ? AND n = ?", id, n).toArray()[0];
        // The video went (removed, or the mix ended) while it was being sent.
        if (!piece) return c.error(new Error("the video is gone"));
        const bytes = new Uint8Array(piece.data);
        const base = n * CLIP_PIECE_BYTES;
        c.enqueue(bytes.subarray(Math.max(0, start - base), Math.min(bytes.byteLength, end - base + 1)));
        n++;
      },
    });
    return new Response(body, { status, headers });
  }

  // ---- People: a picture of themselves ----

  private present(memberId: string) {
    const st = this.sql.exec<{ status: string }>("SELECT status FROM kit_members WHERE id = ?", memberId).toArray()[0]?.status;
    return st !== undefined && st !== "left" && st !== "removed";
  }

  private dropFaceIfGone(memberId: string) {
    try {
      if (memberId && !this.present(memberId)) this.sql.exec("DELETE FROM mix_faces WHERE member_id = ?", memberId);
    } catch {
      // The space went meanwhile.
    }
  }

  private async putFace(request: Request, me: Member | undefined) {
    if (!me || RANK[me.role] < RANK.editor) return err(403, "you can only look at this mix");
    const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!(IMAGE_TYPES as readonly string[]).includes(type)) return err(415, "only JPEG or WebP pictures, please");
    if (Number(request.headers.get("content-length")) > FACE_MAX_BYTES) return err(413, "that picture is too big");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > FACE_MAX_BYTES) return err(413, "that picture is too big");
    if (bytes.byteLength === 0) return err(400, "that picture is empty");
    const full = this.noRoomFor(bytes.byteLength, this.heldForPhotos(me.id));
    if (full) return full;
    const etag = `"${crypto.randomUUID()}"`;
    this.sql.exec(
      "INSERT INTO mix_faces (member_id, type, bytes, data, etag, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(member_id) DO UPDATE SET type = excluded.type, bytes = excluded.bytes, data = excluded.data, etag = excluded.etag, at = excluded.at",
      me.id, type, bytes.byteLength, bytes, etag, Date.now(),
    );
    return json({ ok: true });
  }

  private dropFace(me: Member | undefined) {
    if (!me || RANK[me.role] < RANK.editor) return err(403, "you can only look at this mix");
    this.sql.exec("DELETE FROM mix_faces WHERE member_id = ?", me.id);
    return json({ ok: true });
  }

  /** Members and watchers, before the show too: a picture is how the group sees who is in. */
  private getFace(request: Request, memberId: string) {
    const row = this.sql.exec<{ type: string; data: ArrayBuffer; etag: string }>("SELECT type, data, etag FROM mix_faces WHERE member_id = ?", memberId).toArray()[0];
    if (!row || !this.present(memberId)) return err(404, "they have no picture");
    const headers = { "cache-control": "private, no-cache", etag: row.etag };
    const asked = request.headers.get("if-none-match");
    if (asked && asked.split(",").some((t) => t.trim().replace(/^W\//, "") === row.etag)) return new Response(null, { status: 304, headers });
    return new Response(row.data as BodyInit, { headers: { ...headers, "content-type": row.type } });
  }

  private async live(request: Request, me: Member | undefined) {
    if (!me) return err(403, "only people in the mix can run the show");
    const s = (await request.json().catch(() => null)) as Partial<LiveState> | null;
    if (!s || typeof s.slide !== "number" || !Number.isInteger(s.slide) || typeof s.playing !== "boolean" || (s.photoId !== undefined && typeof s.photoId !== "string"))
      return err(400, "that isn't a slide");
    const sub = typeof s.sub === "number" && Number.isInteger(s.sub) && s.sub >= 0 && s.sub <= 1000 ? s.sub : undefined;
    const round = typeof s.round === "number" && Number.isInteger(s.round) && s.round > 0 && s.round <= 1000 ? s.round : undefined;
    const state: LiveState = {
      slide: s.slide,
      playing: s.playing,
      ...(s.photoId ? { photoId: s.photoId.slice(0, 64) } : {}),
      ...(sub !== undefined ? { sub } : {}),
      ...(typeof s.auto === "boolean" ? { auto: s.auto } : {}),
      ...(typeof s.started === "boolean" ? { started: s.started } : {}),
      ...(round !== undefined ? { round } : {}),
    };
    this.broadcast({ t: "live", by: me.id, ...state, at: Date.now() });
    return json({ ok: true });
  }

  private status(me?: Member): MixStatus {
    const info = readMixInfo(this.space().info);
    const counts: Record<string, number> = {};
    for (const r of this.sql.exec<{ by: string; n: number }>("SELECT by, COUNT(*) AS n FROM mix_photos GROUP BY by")) counts[r.by] = r.n;
    const bytes =
      (this.sql.exec<{ b: number | null }>("SELECT SUM(f.bytes) AS b FROM mix_files f JOIN mix_photos p ON p.id = f.photo_id").one().b ?? 0) +
      (this.sql.exec<{ b: number | null }>("SELECT SUM(c.bytes) AS b FROM mix_clips c JOIN mix_photos p ON p.id = c.photo_id WHERE c.whole = 1").one().b ?? 0);
    return { open: this.isOpen(), screens: this.screens(), ...(info.expiresAt !== undefined ? { expiresAt: info.expiresAt } : {}), perPerson: info.perPerson, counts, bytes, videoRoom: this.videoRoom(), ...(me && RANK[me.role] >= RANK.editor ? { photosFit: !this.noRoomFor(PHOTO_MAX_BYTES, this.heldForPhotos(me.id)) } : {}) };
  }
}

export default {
  async fetch(request, env) {
    // "Open on the TV" (/api/tv/*), then the kit (/api/spaces/*); everything else is the app's files.
    try {
      return (await handlePairApi(request, env)) ?? (await handleSpacesApi(request, env, env.SPACE)) ?? env.ASSETS.fetch(request);
    } catch (e) {
      // A Durable Object Cloudflare wouldn't run or let write (the day's free allowance, the account's storage):
      // the app gets JSON it can put into words, not an error page.
      const message = String((e as Error | undefined)?.message ?? e);
      console.error("request failed", message);
      if (/SQLITE_FULL|disk is full/i.test(message)) return err(503, "the server is out of room", "server-full");
      if (/exceed|limit|quota|free tier|daily/i.test(message)) return err(503, "the server has done all it can for today", "today");
      return err(500, "something went wrong on the server; try again", "server");
    }
  },
} satisfies ExportedHandler<Env>;
