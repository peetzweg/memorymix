import { useEffect, useState } from "react";
import { openViewLink, parseLink } from "spaces-kit/client";
import { newPairCode, openBox, pairUrl, PAIR_POLL_MS, PAIR_TTL_MS, showPairCode, slotOf, slotPath } from "../core/pair";
import { Qr } from "../app/ui";
import { navigate } from "../app/router";

/**
 * The big screen's front door, `/tv`: a code and a QR, waiting for a phone in a mix to send its watch link.
 * No buttons (a TV has no good pointer). A slot that runs out, or a box that won't open, gets a new code.
 */
export function Tv() {
  const [code, setCode] = useState<string>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    const fresh = newPairCode();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = (ms: number) => {
      if (live) timer = setTimeout(() => setRound((r) => r + 1), ms);
    };
    void (async () => {
      const slot = await slotOf(fresh);
      const path = slotPath(slot);
      const opened = await fetch(path, { method: "PUT" }).catch(() => undefined);
      if (!live) return;
      // Taken (a one-in-a-billion clash) or the server isn't there: try again with another code shortly.
      if (!opened?.ok) return again(opened?.status === 409 ? 0 : 5000);
      setCode(fresh);
      const until = Date.now() + PAIR_TTL_MS - PAIR_POLL_MS;
      while (live && Date.now() < until) {
        await new Promise((r) => (timer = setTimeout(r, PAIR_POLL_MS)));
        if (!live) return;
        const res = await fetch(path).catch(() => undefined);
        if (!live) return;
        if (!res || res.status === 204) continue;
        if (res.status !== 200) break; // gone: a new code
        try {
          const { box } = (await res.json()) as { box: string };
          const url = await openBox(fresh, box);
          const link = parseLink(url);
          if (!link || !("spaceId" in link)) break;
          await openViewLink(url);
          if (live) navigate(`/m/${link.spaceId}/show`, true);
          return;
        } catch {
          break; // a box that won't open is ignored, and the code replaced
        }
      }
      again(0);
    })();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [round]);

  return (
    <main className="tv">
      <p className="tv-name">Memory Mix</p>
      <div className="tv-body">
        <div className="tv-text">
          <p className="tv-say">Open your mix on your phone, tap Put it on the TV, and type this code</p>
          <p className="tv-code" aria-live="polite">{code ? showPairCode(code) : " "}</p>
        </div>
        {/* Its room is kept while the code is on its way, so the code and the QR don't push each other when they come. */}
        <div className="tv-qr" style={code ? undefined : { visibility: "hidden" }}>
          {code ? <Qr value={pairUrl(location.origin, code)} /> : <span className="qr qr-wait" />}
          <p>Or scan this</p>
        </div>
      </div>
    </main>
  );
}
