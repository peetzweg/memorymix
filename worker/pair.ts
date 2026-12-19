// "Open on the TV": the Worker's own /api/tv/:slot routes and the small Durable Object behind each slot.
// The contract (routes, statuses, why it is safe) is src/core/pair.ts. Nothing about a slot or a box is
// ever logged here: no console calls in this file, on purpose.
import { DurableObject } from "cloudflare:workers";
import { isSlot, PAIR_BOX_MAX, PAIR_TTL_MS } from "../src/core/pair";

/** Posts one slot takes before it says 429 (right codes post once; this caps guessing at one slot). */
export const SLOT_POST_TRIES = 5;

export interface PairEnv {
  TV: DurableObjectNamespace<TvSlot>;
  /** Per client address: opening slots and posting to them. Optional, like the kit's SPACES_ANON_LIMIT. */
  TV_LIMIT?: RateLimit;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, PUT, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: { ...(data === null ? {} : { "content-type": "application/json" }), "cache-control": "no-store", ...CORS, ...headers },
  });
const err = (status: number, error: string, headers: Record<string, string> = {}) => json({ error }, status, headers);

/** What a slot's object answers: a status and a body for the Worker to send on. */
export type SlotReply = { status: number; body: { error?: string; expiresAt?: number; box?: string; ok?: boolean } | null; retryAfter?: number };

/** One per slot name. Stores nothing until a valid PUT; an alarm removes it at the end of its life. */
export class TvSlot extends DurableObject {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
  }

  private row(now = Date.now()) {
    if (!this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'slot'").toArray().length) return undefined;
    const r = this.sql.exec<{ expires_at: number; box: string | null; tries: number }>("SELECT expires_at, box, tries FROM slot").toArray()[0];
    if (!r) return undefined;
    // A late alarm mustn't keep a slot alive past its life.
    if (now >= r.expires_at) return void this.drop();
    return r;
  }

  private drop() {
    this.sql.exec("DROP TABLE IF EXISTS slot");
    void this.ctx.storage.deleteAlarm();
  }

  async open(): Promise<SlotReply> {
    if (this.row()) return { status: 409, body: { error: "that code is taken; make a new one" } };
    const expiresAt = Date.now() + PAIR_TTL_MS;
    this.sql.exec("CREATE TABLE IF NOT EXISTS slot (expires_at INTEGER NOT NULL, box TEXT, tries INTEGER NOT NULL DEFAULT 0)");
    this.sql.exec("DELETE FROM slot");
    this.sql.exec("INSERT INTO slot (expires_at) VALUES (?)", expiresAt);
    await this.ctx.storage.setAlarm(expiresAt);
    return { status: 201, body: { expiresAt } };
  }

  async take(): Promise<SlotReply> {
    const r = this.row();
    if (!r) return { status: 404, body: { error: "no such code" } };
    if (r.box === null) return { status: 204, body: null };
    // Read once: the slot is gone with it.
    this.drop();
    return { status: 200, body: { box: r.box } };
  }

  async post(box: string): Promise<SlotReply> {
    const r = this.row();
    if (!r) return { status: 404, body: { error: "no such code" } };
    if (r.tries >= SLOT_POST_TRIES) return { status: 429, body: { error: "too many tries for this code" }, retryAfter: Math.ceil((r.expires_at - Date.now()) / 1000) };
    this.sql.exec("UPDATE slot SET tries = tries + 1");
    if (r.box !== null) return { status: 404, body: { error: "that screen has a link already" } };
    this.sql.exec("UPDATE slot SET box = ?", box);
    return { status: 200, body: { ok: true } };
  }

  override async alarm() {
    this.drop();
  }
}

/** Roughly one key per client: the address, or for IPv6 its /64 (one household or phone gets a whole /64). */
function clientKey(request: Request) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
}

/** Answers /api/tv/*; undefined for anything else. */
export async function handlePairApi(request: Request, env: PairEnv): Promise<Response | undefined> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/api/tv/")) return undefined;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...CORS, "cache-control": "no-store" } });
  const slot = pathname.slice("/api/tv/".length);
  if (!isSlot(slot)) return err(404, "no such code");
  const m = request.method;
  if (m !== "GET" && m !== "PUT" && m !== "POST") return err(405, "not here", { allow: "GET, PUT, POST, OPTIONS" });

  if (m !== "GET" && env.TV_LIMIT && !(await env.TV_LIMIT.limit({ key: `${m} ${clientKey(request)}` })).success)
    return err(429, "too many tries; wait a minute", { "retry-after": "60" });

  let box: string | undefined;
  if (m === "POST") {
    if (Number(request.headers.get("content-length")) > PAIR_BOX_MAX + 64) return err(413, "that is too big");
    const text = await request.text();
    if (text.length > PAIR_BOX_MAX + 64) return err(413, "that is too big");
    const b = (() => {
      try {
        return (JSON.parse(text) as { box?: unknown } | null)?.box;
      } catch {
        return undefined;
      }
    })();
    if (typeof b !== "string" || !b || !/^[\w-]+$/.test(b)) return err(400, "send { box }");
    if (b.length > PAIR_BOX_MAX) return err(413, "that is too big");
    box = b;
  }

  const object = env.TV.get(env.TV.idFromName(slot));
  const reply = m === "PUT" ? await object.open() : m === "GET" ? await object.take() : await object.post(box!);
  return json(reply.body, reply.status, reply.retryAfter !== undefined ? { "retry-after": String(Math.max(1, reply.retryAfter)) } : {});
}
