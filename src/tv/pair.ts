import { api, createInvite } from "spaces-kit/client";
import { sealLink, slotOf, slotPath } from "../core/pair";
import { linkRefusal } from "../app/ui";

/** What happened when a phone sent a mix to a screen, in one line each. */
export type SendResult = { ok: true } | { ok: false; say: string };

/** Make a watch link for this mix, seal it with the code, and send it to the screen that shows the code. */
export async function sendToScreen(spaceId: string, code: string): Promise<SendResult> {
  let url: string;
  let linkId: string;
  try {
    const made = await createInvite(spaceId, { kind: "view", role: "viewer" });
    url = made.url;
    linkId = made.invite.id;
  } catch (e) {
    return { ok: false, say: linkRefusal(e) };
  }
  let res: Response;
  try {
    const box = await sealLink(code, url);
    res = await fetch(slotPath(await slotOf(code)), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ box }) });
  } catch {
    return { ok: false, say: "Can't reach the screen right now. Are you online?" };
  }
  if (res.ok) return { ok: true };
  // The screen never got it: turned off again, so a mistyped code doesn't use up one of the 20 links a person may
  // have working (spaces-kit 1.1.0; a watch link works for 30 days).
  void api.revokeInvite(spaceId, linkId).catch(() => undefined);
  if (res.status === 404) return { ok: false, say: "No screen is showing that code. Check it, or wait for a new one." };
  if (res.status === 429) {
    const secs = Number(res.headers.get("retry-after")) || 60;
    const mins = Math.max(1, Math.ceil(secs / 60));
    return { ok: false, say: `Too many tries. Try again in ${mins} ${mins === 1 ? "minute" : "minutes"}.` };
  }
  return { ok: false, say: "That didn't work. Try again." };
}
