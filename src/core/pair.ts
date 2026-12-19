/**
 * "Open on the TV": a big screen (a TV's browser, a laptop on the TV) shows a code, and a phone that is
 * in a mix sends that screen the mix's watch link. Plain module: the Worker, the TV page and the app import it.
 *
 * THE CONTRACT. Why it is safe to let anyone open a slot and anyone try a code:
 *   - A code only ever lets a phone PUSH a watch link to a waiting screen. A screen can never pull a mix by
 *     code, so guessing codes shows a stranger nothing. The worst a guess does is put the guesser's own mix
 *     on someone's TV, and the server limits the tries.
 *   - A slot lives PAIR_TTL_MS, takes one link, and is gone once the screen has read it.
 *   - The server never learns the code: the slot's name is a hash of it, and the link travels sealed with a
 *     key made from the code. (Six characters are few: this keeps the watch link out of logs and memory in
 *     the clear, it is not a wall against whoever runs the server.)
 *
 * The Worker's own routes (not a space's; no member key, answered to any origin like the kit's):
 *   PUT  /api/tv/:slot    the screen opens its slot                    201 { expiresAt } · 409 taken
 *   GET  /api/tv/:slot    the screen asks whether a link has arrived   200 { box } (once; then the slot is gone)
 *                         (it asks every PAIR_POLL_MS)                 204 not yet · 404 no such slot (expired, or read)
 *   POST /api/tv/:slot    a phone sends { box }                        200 { ok: true } · 404 no such slot, or it has a link already
 *                                                                      413 over PAIR_BOX_MAX · 429 too many tries, with Retry-After
 * Errors are JSON `{ error }`.
 *
 * The pages:
 *   /tv            the screen: makes a code, opens the slot, shows the code and a QR of `pairUrl(origin, code)`, waits
 *   /pair#CODE     the phone, from the QR: pick the mix (when it's in several), confirm, send
 *   and in a mix: "Put it on the TV", where the code is typed
 */

/** No I, L, O, Q, 0 or 1: a code is read off a TV across a room and typed on a phone, and in a display face a Q is easy to take for an O. */
export const PAIR_ALPHABET = "ABCDEFGHJKMNPRSTUVWXYZ23456789";
export const PAIR_CODE_LENGTH = 6;
export const PAIR_TTL_MS = 10 * 60 * 1000;
export const PAIR_POLL_MS = 2000;
export const PAIR_BOX_MAX = 2048;

export const pairUrl = (origin: string, code: string) => `${origin}/pair#${code}`;
export const slotPath = (slot: string) => `/api/tv/${slot}`;

export function newPairCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(PAIR_CODE_LENGTH * 2));
  let code = "";
  // Rejection sampling, so every character is equally likely.
  for (let i = 0; code.length < PAIR_CODE_LENGTH; i++) {
    const b = i < bytes.length ? bytes[i]! : crypto.getRandomValues(new Uint8Array(1))[0]!;
    if (b < 256 - (256 % PAIR_ALPHABET.length)) code += PAIR_ALPHABET[b % PAIR_ALPHABET.length];
  }
  return code;
}

/** What a person typed, as a code: upper case, without spaces and dashes. Undefined when it can't be one (a letter no code has, like O or Q, or the wrong length). */
export function cleanPairCode(typed: string): string | undefined {
  const code = typed.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== PAIR_CODE_LENGTH || [...code].some((c) => !PAIR_ALPHABET.includes(c))) return undefined;
  return code;
}

/** How a code is shown: "K7M 2RP". */
export const showPairCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** The slot's name on the server: a hash of the code, so the server never holds the code. 32 hex characters. */
export async function slotOf(code: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(`memory-mix tv slot ${code}`))).slice(0, 32);
}

export const isSlot = (slot: string) => /^[0-9a-f]{32}$/.test(slot);

async function keyOf(code: string) {
  const material = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("memory-mix tv box"), iterations: 100_000 }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Seal a watch link for the screen that shows this code. */
export async function sealLink(code: string, link: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(code), enc.encode(link)));
  const box = new Uint8Array(iv.length + sealed.length);
  box.set(iv);
  box.set(sealed, iv.length);
  return b64url(box);
}

/** Open what a phone sent. Throws when it wasn't sealed with this code. */
export async function openBox(code: string, box: string): Promise<string> {
  const bytes = unb64url(box);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await keyOf(code), bytes.slice(12));
  return new TextDecoder().decode(plain);
}
