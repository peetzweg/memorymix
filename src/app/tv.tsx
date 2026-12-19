import { useState, type FormEvent } from "react";
import { useSpaces } from "spaces-kit/react";
import { cleanPairCode, PAIR_CODE_LENGTH, showPairCode } from "../core/pair";
import { sendToScreen } from "../tv/pair";
import { Go, GoLink, Tray } from "./ui";

/** "Show it on that screen": one button, one line to say what happened. */
function useSend(spaceId: string) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
  async function send(code: string) {
    setBusy(true);
    setSaid(undefined);
    const r = await sendToScreen(spaceId, code);
    setBusy(false);
    setSaid(r.ok ? { ok: true, text: "It's on. The screen takes it from here." } : { ok: false, text: r.say });
  }
  return { busy, said, send };
}

/** In a mix: type the code the TV shows. Below, quietly, the other ways onto a big screen. */
export function PutOnTv({ id, onClose }: { id: string; onClose(): void }) {
  const [typed, setTyped] = useState("");
  const code = cleanPairCode(typed);
  const { busy, said, send } = useSend(id);
  function go(e: FormEvent) {
    e.preventDefault();
    if (code) void send(code);
  }
  return (
    <Tray title="Put it on the TV" onClose={onClose}>
      <form className="stack" onSubmit={go}>
        <p>
          On the TV, open <strong>{location.host}/tv</strong> and type the code it shows.
        </p>
        <input
          className="code-input"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="K7M 2RP"
          aria-label="The code on the TV"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={PAIR_CODE_LENGTH + 2}
          enterKeyHint="go"
        />
        {/* Two lines kept for what happened, so the tray doesn't jump when the answer comes. */}
        <p className={`said${said && !said.ok ? " warn" : ""}`} role="status">
          {said?.text}
        </p>
        <div className="tray-foot">
          <Go seed="go:tv" disabled={!code || busy}>
            <span className="swap">
              <span aria-hidden={busy}>Show it</span>
              <span aria-hidden={!busy}>Sending…</span>
            </span>
          </Go>
        </div>
      </form>
      <h2 className="quiet-head">Other ways</h2>
      <ul className="ways">
        <li>iPhone and Apple TV: open Control Center, tap Screen Mirroring and pick the TV. Turn the phone sideways.</li>
        <li>Chromecast: in Chrome on a laptop, choose Cast from the menu. On Android, tap Screen Cast in Quick Settings.</li>
        <li>Laptop: plug it into the TV with an HDMI cable, open the mix and press full screen.</li>
      </ul>
    </Tray>
  );
}

/** `/pair#CODE`: someone scanned the TV's QR. Pick the mix, confirm, send. */
export function Pair({ code: raw }: { code: string }) {
  const code = cleanPairCode(raw);
  const { spaces } = useSpaces();
  const loading = !spaces;
  const mine = (spaces ?? []).filter((s) => s.me && !s.denied);
  const [picked, setPicked] = useState<string>();
  const chosen = picked ?? (mine.length === 1 ? mine[0]!.id : undefined);
  const title = mine.find((s) => s.id === chosen)?.title;
  const { busy, said, send } = useSend(chosen ?? "");
  if (loading) return <main className="screen" />;
  if (!code)
    return (
      <main className="screen">
        <h1>That code doesn't look right</h1>
        <p className="lede">Scan the code on the TV again.</p>
        <div className="end">
          <GoLink seed="go:home" href="/">
            Go home
          </GoLink>
        </div>
      </main>
    );
  if (!mine.length)
    return (
      <main className="screen">
        <h1>You're not in a mix yet</h1>
        <p className="lede">Join or make a mix on this phone first, then scan the TV again.</p>
        <div className="end">
          <GoLink seed="go:home" href="/">
            Go home
          </GoLink>
        </div>
      </main>
    );
  if (!chosen)
    return (
      <main className="screen">
        <h1>Which mix?</h1>
        <p className="lede">
          For the screen that shows <span className="nowrap">{showPairCode(code)}</span>.
        </p>
        <div className="stack-words" style={{ marginTop: 20 }}>
          {mine.map((s) => (
            <button key={s.id} className="word" onClick={() => setPicked(s.id)}>
              {s.title}
            </button>
          ))}
        </div>
      </main>
    );
  return (
    <main className="screen">
      <h1 className={(title?.length ?? 0) > 24 ? "long" : undefined}>
        Show {title} on the screen that shows <span className="nowrap">{showPairCode(code)}</span>?
      </h1>
      <p className={`said${said && !said.ok ? " warn" : ""}`} role="status" style={{ marginTop: 14 }}>
        {said?.text}
      </p>
      <div className="end">
        {said?.ok ? (
          <GoLink seed="go:open-mix" href={`/m/${chosen}`}>
            Open the mix
          </GoLink>
        ) : (
          <Go seed="go:tv" disabled={busy} onClick={() => void send(code)}>
            <span className="swap">
              <span aria-hidden={busy}>Show it</span>
              <span aria-hidden={!busy}>Sending…</span>
            </span>
          </Go>
        )}
        {mine.length > 1 && !said?.ok && (
          <button className="word" onClick={() => setPicked(undefined)}>
            Another mix
          </button>
        )}
      </div>
    </main>
  );
}
