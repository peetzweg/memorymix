import { useState } from "react";
import { AVATAR_COLORS } from "../core/mix";
import { Story } from "./Story";

/**
 * `/demo/story`: the story on sample data, without an invite, to look at and to break. `?data=` picks the data
 * (`worst`: a 40-letter name without spaces and a 60-letter title; `short`: a one-letter name; `nobody`: no
 * inviter's name; `script`: right-to-left and CJK text). `?bare` hides the switch, for screenshots.
 */
const SETS = {
  demo: { label: "Demo", inviter: "Anna", title: "Christmas 2026", members: 1 },
  worst: { label: "Worst case", inviter: "Maximiliandergroßeundwunderbarevonundzuu", title: "Our very long family Christmas with everyone, 2026 edition!!", members: 7 },
  short: { label: "One letter", inviter: "Q", title: "Xmas", members: 2 },
  nobody: { label: "No name", inviter: undefined, title: "Christmas 2026", members: 4 },
  script: { label: "Non-Latin", inviter: "محمد عبد الله", title: "家族のクリスマス 2026 年の思い出", members: 3 },
} as const;
type SetId = keyof typeof SETS;

const QS = new URLSearchParams(location.search);

export function StoryDemo() {
  const [data, setData] = useState<SetId>(() => (QS.get("data") as SetId) in SETS ? (QS.get("data") as SetId) : "demo");
  const [run, setRun] = useState(0);
  const [over, setOver] = useState(false);
  const d = SETS[data];
  const pick = (id: SetId) => {
    const q = new URLSearchParams(location.search);
    if (id === "demo") q.delete("data");
    else q.set("data", id);
    history.replaceState(null, "", `${location.pathname}${q.size ? `?${q}` : ""}`);
    setData(id);
    setOver(false);
    setRun((r) => r + 1);
  };
  return (
    <>
      {over ? (
        <main className="screen">
          <h1>The join screen comes here.</h1>
          <div className="end">
            <button className="word" onClick={() => (setOver(false), setRun((r) => r + 1))}>
              Play it again
            </button>
          </div>
        </main>
      ) : (
        <Story
          key={`${data}:${run}`}
          inviter={d.inviter}
          title={d.title}
          you={{ color: AVATAR_COLORS[d.members % AVATAR_COLORS.length]!, seed: `demo-you-${data}` }}
          onDone={() => setOver(true)}
          remember={false}
        />
      )}
      {!QS.has("bare") && (
        <div
          role="radiogroup"
          aria-label="Data"
          onPointerDown={(e) => e.stopPropagation()}
          style={{ position: "fixed", zIndex: 3000, left: 8, bottom: "calc(env(safe-area-inset-bottom) + 4px)", display: "flex", gap: 2, padding: 2, borderRadius: 999, background: "#ddd", font: "11px system-ui", maxWidth: "calc(100vw - 90px)", overflowX: "auto" }}
        >
          {(Object.keys(SETS) as SetId[]).map((id) => (
            <button
              key={id}
              role="radio"
              aria-checked={id === data}
              onClick={() => pick(id)}
              style={{ border: 0, borderRadius: 999, padding: "4px 8px", whiteSpace: "nowrap", background: id === data ? "#fff" : "transparent", color: "#000", font: "inherit", cursor: "pointer" }}
            >
              {SETS[id].label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
