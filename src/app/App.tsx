import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { acceptTransfer, createInvite, createLocalSpace, createTransferLink, deleteSpace, forgetSpace, isOtherMember, leaveSpace, transferFromLocation, inviteFromLocation, lastName, peekSpace, publishSpace, type SpaceClient, type SpaceView } from "spaces-kit/client";
import { useInvite, useSpace, useSpaces } from "spaces-kit/react";
import { isPresent, type Member } from "spaces-kit/protocol";
import {
  AVATAR_COLORS,
  canSee,
  colorOf,
  freeColors,
  personColors,
  isOpen,
  clipsLeftFor,
  CLIP_MAX_SECONDS,
  SLIDE_SECONDS,
  inShowOrder,
  isLiveMessage,
  leftFor,
  mixReducer,
  newMixInfo,
  PER_PERSON_DEFAULT,
  PER_PERSON_MAX,
  personOf,
  photosOf,
  shapeOf,
  GREETING_MAX,
  readMixInfo,
  TITLE_MAX,
  TTL_CHOICES_DAYS,
  TTL_DEFAULT_DAYS,
  type MixState,
  type Photo,
  type ShowPrefs,
} from "../core/mix";
import { clipUrl, faceUrl, photoUrl, rememberFace, removeFace, sendLive, uploadFace } from "../photos/remote";
import { isVideo, prepareFace, readMeta } from "../photos/prepare";
import { STOPPED, TOO_BIG, TOO_BIG_TO_SEND } from "../photos/shrink-plan";
import { nearestPlace } from "../places/index";
import { useAddPhotos, type Upload } from "../photos/useAddPhotos";
import { photoEdit, stillPicked } from "../photos/edit";
import { Show } from "../show/index";
import { ShowDemo } from "../show/demo";
import type { ShowLive, ShowProps } from "../show/types";
import { link, navigate, usePath } from "./router";
import { BackIcon, Check, ColorPick, disappears, Fold, Go, GoLink, initials, LinkBox, linkRefusal, MoreIcon, nameLength, PlusIcon, Splot, Thumb, Tile, Tray } from "./ui";
import { Pair, PutOnTv } from "./tv";
import { SavePhotos } from "./Save";
import { SaveVideo } from "./Film";
import { nameOf, showFaces, showSlides } from "./showData";
import { Story, storySeen } from "./Story";
import { StoryDemo } from "./StoryDemo";
import { Tv } from "../tv/Tv";
import { isScreensMessage } from "../core/mix";
import { mixStatus } from "../photos/remote";
import { PUT_ON_TV } from "../../app.config";

type MixView = SpaceView<MixState> & { client: SpaceClient<MixState> };

export function App() {
  const path = usePath();
  if (path.startsWith("/demo/show")) return <ShowDemo />;
  if (path.startsWith("/demo/story")) return <StoryDemo />;
  if (path === "/tv" || path.startsWith("/tv#") || path.startsWith("/tv/")) return <Tv />;
  if (path.startsWith("/pair")) return <Pair key={path} code={location.hash.slice(1)} />;
  if (transferFromLocation()) return <Receive />;
  if (path.startsWith("/join/")) {
    const inv = inviteFromLocation() ?? { spaceId: path.split("/")[2]?.split("#")[0] ?? "", token: "" };
    return <Join key={inv.token} spaceId={inv.spaceId} token={inv.token} />;
  }
  const preview = path.match(/^\/m\/([\w-]+)\/preview/);
  if (preview) return <ShowRoute key={preview[1]} id={preview[1]!} preview />;
  const show = path.match(/^\/m\/([\w-]+)\/show/);
  if (show) return <ShowRoute key={show[1]} id={show[1]!} />;
  const mix = path.match(/^\/m\/([\w-]+)/);
  if (mix) return <Mix key={mix[1]} id={mix[1]!} />;
  return <Home />;
}

// ---- home ----

function Home() {
  const { spaces } = useSpaces();
  const [making, setMaking] = useState(false);
  const [pasting, setPasting] = useState(false);
  return (
    <main className="screen">
      <header className="top">
        <span className="brand">Memory Mix</span>
      </header>
      {spaces && spaces.length === 0 && (
        <>
          <h1>A few photos each, watched together.</h1>
          <p className="lede">Friends add photos and short videos, you all watch them together, then it's gone.</p>
        </>
      )}
      {spaces && spaces.length > 0 && (
        <>
          <h1>Your mixes</h1>
          <ul className="mixes">
            {spaces.map((s) => (
              <MixRow key={s.id} id={s.id} title={s.title} denied={!!s.denied} />
            ))}
          </ul>
        </>
      )}
      <div className="end">
        <Go seed="go:new" onClick={() => setMaking(true)}>
          New mix
        </Go>
        <button className="word" onClick={() => setPasting(true)}>
          I have a link
        </button>
      </div>
      {making && <NewMix onClose={() => setMaking(false)} />}
      {pasting && <PasteLink onClose={() => setPasting(false)} />}
    </main>
  );
}

function MixRow({ id, title, denied }: { id: string; title: string; denied: boolean }) {
  const [photos, setPhotos] = useState<Photo[]>();
  const [visible, setVisible] = useState<Photo[]>([]);
  useEffect(() => {
    void peekSpace(id, mixReducer).then(
      (v) => {
        setPhotos(v?.state.photos);
        // Before the show, only your own may be drawn here; the others are only counted.
        if (v) setVisible(v.state.photos.filter((p) => canSee(v.state, p, v.space?.me)));
      },
      () => undefined,
    );
  }, [id]);
  return (
    <li>
      <a {...link(`/m/${id}`)} className="mix-row">
        <span className="mix-thumbs">
          {inShowOrder(visible)
            .slice(0, 3)
            .map((p) => (
              <Thumb key={p.id} spaceId={id} photoId={p.id} />
            ))}
        </span>
        <span className="mix-text">
          <strong>{title}</strong>
          {/* When it ends is for whoever runs the mix, in its menu: here, only how many. */}
          <span>{denied ? "Ended" : `${photos?.length ?? 0} ${photos?.length === 1 ? "photo" : "photos"}`}</span>
        </span>
      </a>
    </li>
  );
}

function PasteLink({ onClose }: { onClose(): void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  function go(e: FormEvent) {
    e.preventDefault();
    try {
      const u = new URL(value.trim(), location.origin);
      if (!u.pathname.startsWith("/join/") && !u.pathname.startsWith("/m/")) throw new Error();
      onClose();
      navigate(u.pathname + u.hash);
    } catch {
      setError("That doesn't look like a Memory Mix link.");
    }
  }
  return (
    <Tray title="Open a link" onClose={onClose}>
      <form onSubmit={go} className="stack">
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="Paste the link here" aria-label="The link" inputMode="url" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="go" />
        <div className="tray-foot">
          {error && <p className="warn">{error}</p>}
          <Go seed="go:open" disabled={!value.trim()}>
            Open it
          </Go>
        </div>
      </form>
    </Tray>
  );
}

const colorKey = (id: string) => `mm:color:${id}`;
const shapeKey = (id: string) => `mm:shape:${id}`;
/**
 * The seed of the splot you type your name into on the join screen, made once per mix on this device. You have no
 * member id yet; once you're in it travels with your colour (`person.color`), so the splot stays the one you saw,
 * on every device. Read again until the mix's log has it.
 */
function joinShape(id: string, make = false): string | undefined {
  try {
    const had = localStorage.getItem(shapeKey(id));
    if (had || !make) return had ?? undefined;
  } catch {
    if (!make) return undefined;
  }
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const seed = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
  try {
    localStorage.setItem(shapeKey(id), seed);
  } catch {
    // Private window: the splot changes once you're in.
  }
  return seed;
}
function forgetJoinShape(id: string) {
  try {
    localStorage.removeItem(shapeKey(id));
  } catch {
    // nothing kept
  }
}
/**
 * The colour shown on the join screen, sent as `person.color` once you're in (if nobody has it by then; the join
 * screen can't see the others' colours, so it guesses the next one the mix hands out).
 */
function keepColor(id: string, color: string, members: number) {
  try {
    localStorage.setItem(colorKey(id), JSON.stringify({ color, members }));
  } catch {
    // Private window: you get the first free colour.
  }
}
/** What the join screen kept, without taking it: the colour it showed and how many were in then. */
function peekKept(id: string): { color?: string; members?: number } {
  try {
    const raw = localStorage.getItem(colorKey(id));
    return raw?.startsWith("{") ? (JSON.parse(raw) as { color?: string; members?: number }) : raw ? { color: raw } : {};
  } catch {
    return {};
  }
}
function takeKeptColor(id: string): string | undefined {
  try {
    const raw = localStorage.getItem(colorKey(id));
    localStorage.removeItem(colorKey(id));
    if (!raw) return undefined;
    // An older build kept the bare colour.
    return raw.startsWith("{") ? (JSON.parse(raw) as { color: string }).color : raw;
  } catch {
    return undefined;
  }
}

const dayLabel = (d: number) => (d === 1 ? "A day" : d === 7 ? "A week" : d === 30 ? "A month" : `${d} days`);

function NewMix({ onClose }: { onClose(): void }) {
  const [title, setTitle] = useState("");
  const [name, setName] = useState(lastName.get);
  const [days, setDays] = useState<number>(TTL_DEFAULT_DAYS);
  const [perPerson, setPerPerson] = useState(PER_PERSON_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const titleRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  async function create(e: FormEvent) {
    e.preventDefault();
    // Always ready to press: what's missing is said, and the caret goes there.
    if (!title.trim() || !name.trim()) {
      setError(!title.trim() ? "Give the mix a name first." : "Type your name first.");
      (!title.trim() ? titleRef : nameRef).current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    let id: string | undefined;
    try {
      const space = await createLocalSpace(title.trim(), { info: newMixInfo(days, perPerson), name: name.trim() });
      id = space.id;
      lastName.set(name.trim());
      await publishSpace(space.id, name.trim());
      onClose();
      navigate(`/m/${space.id}`);
    } catch {
      if (id) void forgetSpace(id);
      setError(navigator.onLine ? "That didn't work. Try again in a moment." : "You're offline. A mix lives on the server from the start, so connect and try again.");
      setBusy(false);
    }
  }

  return (
    <Tray title="New mix" onClose={onClose}>
      <form onSubmit={create} className="stack">
        <label className="field">
          Call it
          <input ref={titleRef} autoFocus value={title} onChange={(e) => (setTitle(e.target.value), setError(undefined))} placeholder="Lisbon 2026" maxLength={60} autoComplete="off" />
        </label>
        <label className="field">
          Your name
          <input ref={nameRef} value={name} onChange={(e) => (setName(e.target.value), setError(undefined))} placeholder="How your friends know you" maxLength={40} autoComplete="given-name" autoCapitalize="words" autoCorrect="off" spellCheck={false} enterKeyHint="done" />
        </label>
        {/* Whoever makes the mix gets the first colour; it can be changed under "You". */}
        <fieldset className="field">
          <legend>It disappears after</legend>
          <div className="choices">
            {TTL_CHOICES_DAYS.map((d) => (
              <button type="button" key={d} className={d === days ? "on" : ""} aria-pressed={d === days} onClick={() => setDays(d)}>
                {dayLabel(d)}
              </button>
            ))}
          </div>
        </fieldset>
        {/* On Workers Free a mix holds 14 a person at most (src/core/mix.ts, PER_PERSON_MAX): no choice to offer. */}
        {PER_PERSON_CHOICES.length > 1 && (
          <fieldset className="field">
            <legend>Photos each</legend>
            <div className="choices">
              {PER_PERSON_CHOICES.map((n) => (
                <button type="button" key={n} className={n === perPerson ? "on" : ""} aria-pressed={n === perPerson} onClick={() => setPerPerson(n)}>
                  {n}
                </button>
              ))}
            </div>
            {perPerson === 24 && <small className="aside">Two a month</small>}
          </fieldset>
        )}
        <div className="tray-foot">
          <Go seed="go:make" disabled={busy}>
            <span className="swap">
              <span aria-hidden={busy}>Make the mix</span>
              <span aria-hidden={!busy}>Making it…</span>
            </span>
          </Go>
          {/* Under the button, where it pushes nothing. */}
          {error && <p className="warn">{error}</p>}
        </div>
      </form>
    </Tray>
  );
}

// ---- one mix ----



const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
const joinNames = (ns: string[]) => (ns.length < 2 ? (ns[0] ?? "") : `${ns.slice(0, -1).join(", ")} or ${ns[ns.length - 1]}`);

/** An upload's error, said plainly, with what to do about it. */
function plainError(e?: string) {
  const m = (e ?? "").toLowerCase();
  // Room (src/core/mix.ts, "Room"), and Cloudflare's own limits on the free plan (docs/cloudflare-free-plan.md).
  if (/room for videos/.test(m)) return "There's no more room for videos in this mix. Photos still fit.";
  if (/out of room/.test(m)) return "Memory Mix is out of room right now. Try again in a few days.";
  if (/for today/.test(m)) return "Memory Mix has done all it can for today. Try again tomorrow.";
  if (/on the server|didn't answer/.test(m)) return "Something went wrong. Add it again in a moment.";
  if (/fetch|network|offline|failed to/.test(m)) return "No connection. Check your internet and add it again.";
  if (/seconds/.test(m)) return `That video is too long. Videos can be up to ${CLIP_MAX_SECONDS} seconds.`;
  // Videos are made smaller on the phone first (src/photos/shrink-plan.ts has these sentences).
  if (/from this phone/.test(m)) return TOO_BIG_TO_SEND;
  if (/video is too big/.test(m)) return TOO_BIG;
  if (/while it was getting ready/.test(m)) return STOPPED;
  if (/can't be opened/.test(m)) return "That one isn't a photo or video we can use. Try another.";
  if (/decode|image|picture|format|kind of|support/.test(m)) return "That one isn't a photo or video we can use. Try another.";
  if (/finish|stopped/.test(m)) return "That one stopped half way. Add it again.";
  if (/no room/.test(m)) return "This mix has no room for more photos.";
  // Videos are made smaller on the phone first (src/photos/shrink-plan.ts has these sentences).
  if (/from this phone/.test(m)) return TOO_BIG_TO_SEND;
  if (/video is too big/.test(m)) return TOO_BIG;
  if (/while it was getting ready/.test(m)) return STOPPED;
  if (/can't be opened/.test(m)) return "That one isn't a photo or video we can use. Try another.";
  return e ? `That one didn't work: ${e}. Add it again.` : "That one didn't work. Add it again.";
}

/**
 * Why the mix didn't take a change, said plainly. The kit answers "invalid op" when a write failed inside the
 * object (on Workers Free: storage or the day's allowance used up) and "this space is full" at its cap.
 */
function plainRejection(reason: string) {
  if (/invalid op/.test(reason)) return "That didn't save. Try again in a moment.";
  if (/space is full/.test(reason)) return "This mix is full.";
  return reason;
}

const PER_PERSON_CHOICES = [12, 20, 24].filter((n) => n <= PER_PERSON_MAX);

/** The smallest room worth offering a video for. Below it, the picker offers photos only. */
const VIDEO_ROOM_MIN = 1_000_000;
/** Picked and not yet in the mix: being prepared, made smaller (a video) or sent. */
const onItsWay = (u: Upload) => u.stage === "preparing" || u.stage === "shrinking" || u.stage === "sending";

function Mix({ id }: { id: string }) {
  const view = useSpace(id, mixReducer);
/** Picked and not yet in the mix: being prepared, made smaller (a video) or sent. */
const onItsWay = (u: Upload) => u.stage === "preparing" || u.stage === "shrinking" || u.stage === "sending";
  const { space, state, members, client } = view;
  const [steps, setSteps] = useState<{ ids: string[]; at: number }>();
  const setOpen = useCallback((pid?: string) => setSteps(pid ? { ids: [pid], at: 0 } : undefined), []);
  const open = steps?.ids[steps.at];
  const [inviting, setInviting] = useState(false);
  const [onTv, setOnTv] = useState(false);
  const screens = useScreens(id, client);
  const [menu, setMenu] = useState(false);
  const [you, setYou] = useState(false);
  const [asking, setAsking] = useState<{ files: File[]; count: number }>();
  const [onMap, setOnMap] = useMapChoice(id);
  // Picking several of your own photos to remove at once, as a phone's photo app does: "Select", tick them, Remove.
  const [picking, setPicking] = useState(false);
  const [tickedIds, setTickedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [removingMany, setRemovingMany] = useState(false);
  const stopPicking = useCallback(() => (setPicking(false), setTickedIds(new Set()), setRemovingMany(false)), []);
  // Only while your photos are there to tap: not for someone watching, not with none, not once you're finished
  // before the show (they're folded away). After the show has started they stay yours to remove, as they are one at a time.
  const pickable = !!view.space?.me && !view.space.viewToken && photosOf(view.state, view.space.me).length > 0 && !(personOf(view.state, view.space.me).done && !isOpen(view.state));
  useEffect(() => {
    if (!pickable) stopPicking();
  }, [pickable, stopPicking]);
  // Escape leaves it, unless a tray is open (then Escape closes the tray).
  useEffect(() => {
    if (!picking) return;
    const on = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".scrim") && stopPicking();
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [picking, stopPicking]);
  const mineHead = useRef<HTMLHeadingElement>(null);
  // After removing, the photo (and what opened its tray) is gone: the focus goes to "Your photos", not the page's top.
  const toMineHead = useCallback(() => requestAnimationFrame(() => mineHead.current?.focus({ preventScroll: true })), []);
  // No tray opens by itself: back to the mix with the photos there and the count saying so.
  const { uploads, add, dismiss } = useAddPhotos(client);
  // PHOTOS FIRST: how big a video the mix still takes (MixStatus.videoRoom) and whether a photo of yours still fits,
  // asked when the mix opens and again once your uploads settle, so what would be refused isn't offered. Not on
  // every photo someone else adds: each ask reads every photo's row, and on Workers Free rows read are counted per
  // day. Unknown (offline, an older server, or stale): offered, and the server says no if it must.
  const [videoRoom, setVideoRoom] = useState<number>();
  const [photosFit, setPhotosFit] = useState(true);
  const settled = !uploads.some(onItsWay);
  const adds = !!space?.me && !space.viewToken;
  useEffect(() => {
    if (!settled || !adds) return;
    let live = true;
    mixStatus(id).then(
      (s) => {
        if (!live) return;
        setVideoRoom(typeof s.videoRoom === "number" ? s.videoRoom : undefined);
        setPhotosFit(s.photosFit !== false);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id, settled, adds]);
  const input = useRef<HTMLInputElement>(null);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState<string>();
  const sureRef = useRef(false);
  const meId = space?.me;
  const listed = useMemo(() => members.filter(isPresent), [members]);
  // A mix you just made or joined: the server's member list comes a moment later. You are in it anyway, so
  // your splot is there from the start and "Who's in" doesn't grow under you when the list arrives.
  // You come first: the others arrive after you, so nothing you see (your own splot, the one you tap) moves
  // when the list does.
  const people: Member[] = useMemo(() => {
    const you = listed.find((m) => m.id === meId) ?? (meId && space?.name ? ({ id: meId, name: space.name, role: space.role ?? "editor", status: "active", joinedAt: space.createdAt } as Member) : undefined);
    return you ? [you, ...listed.filter((m) => m.id !== meId)] : listed;
  }, [listed, meId, space?.name, space?.role, space?.createdAt]);
  // Everyone's colour, resolved the same way on every device (src/core/mix.ts, personColors). Those who left keep
  // theirs for their photos, after everyone still here.
  const colors = useMemo(() => personColors(state, [...people, ...members.filter((m) => !isPresent(m))]), [state, people, members]);
  // Just in, before the mix's list has come: you are the colour the join screen showed you, and the people
  // who were in then have their places kept, so the list arriving doesn't push the page down.
  const inList = !!meId && listed.some((m) => m.id === meId);
  const justIn = useMemo(() => (inList ? {} : peekKept(id)), [inList, id]);
  const colorFor = (memberId: string) => (memberId === meId && !inList && justIn.color) || colors.get(memberId) || colorOf(state, memberId);
  const waitingFor = inList ? 0 : Math.max(0, (justIn.members ?? 0) - listed.length);
  // Everyone's shape from the state; yours, until the log has it, the one the join screen showed you.
  const myShape = meId ? personOf(state, meId).shape : undefined;
  const brought = useMemo(() => joinShape(id), [id]);
  const shapeFor = (memberId: string) => (memberId === meId && !myShape && brought ? brought : shapeOf(state, memberId));

  // Your colour, kept in the mix's log once you're in and the others are known: the one the join screen showed
  // if nobody has it, otherwise the one you have now. Also when two people took the same one at the same moment:
  // the later one's stored pick follows what everyone already sees, so it doesn't change again later.
  const live = view.status === "live";
  const sent = useRef<string>(undefined);
  const mine_ = meId ? colors.get(meId) : undefined;
  const picked = meId ? state.colors?.[meId] : undefined;
  useEffect(() => {
    if (!meId || !live || !inList || !mine_) return;
    const kept = takeKeptColor(id);
    const want = kept && freeColors(state, listed, meId).includes(kept) ? kept : mine_;
    // The splot from the join screen comes along with it, once.
    const shape = brought && !myShape ? brought : undefined;
    if (myShape && brought) forgetJoinShape(id);
    const key = `${want}:${shape ?? ""}`;
    if ((want === picked && !shape) || sent.current === key) return;
    sent.current = key;
    void Promise.resolve(client.dispatch("person.color", { color: want, ...(shape ? { shape } : {}) })).catch(() => (sent.current = undefined));
  }, [meId, live, inList, mine_, picked, id, client, brought, myShape]); // eslint-disable-line react-hooks/exhaustive-deps

  if (view.status === "loading") return <main className="screen" />;
  if (!space)
    return (
      <main className="screen">
        <h1>This mix isn't on this device.</h1>
        <div className="end">
          <GoLink seed="go:home" href="/">
            Go home
          </GoLink>
        </div>
      </main>
    );
  if (space.denied) return <Ended id={id} title={space.title} />;

  const { perPerson } = readMixInfo(space.info);
  const me = space.me;
  const watcher = !!space.viewToken;
  const mine = me ? photosOf(state, me) : [];
  const left = me ? leftFor(state, me, perPerson) : 0;
  const others = people.filter((m) => m.id !== me);
  const openPhoto = state.photos.find((p) => p.id === open);
  const done = !!me && !!personOf(state, me).done;

  const clipsLeft = me ? clipsLeftFor(state, me) : 0;
  const videosFit = videoRoom === undefined || videoRoom >= VIDEO_ROOM_MIN;
  // Photos picked and on their way: each has its place from the moment it's picked, so the page takes its
  // final shape at the tap, not a row at a time while they upload.
  const pending = uploads.filter((u) => onItsWay(u) && !mine.some((p) => p.id === u.id));
  const uploading = pending.length > 0;
  const shown = mine.length + pending.length;
  const room = left - pending.length;
  const open_ = isOpen(state);
  const maker = space.role === "owner" || space.role === "admin";
  const hostNames = people.filter((m) => (m.role === "owner" || m.role === "admin") && m.id !== me).map((m) => m.name);
  const finished = people.filter((m) => personOf(state, m.id).done).length;
  const pickPhotos = () => input.current?.click();
  const selecting = picking && pickable;
  const ticked = stillPicked(tickedIds, mine);
  const tick = (pid: string) =>
    setTickedIds((s) => {
      const n = new Set(s);
      if (!n.delete(pid)) n.add(pid);
      return n;
    });
  function removeTicked() {
    for (const pid of ticked) void client.dispatch("photo.remove", { id: pid });
    setRemovingMany(false);
    stopPicking();
    toMineHead();
  }
  const tickedNoun = mine.filter((p) => ticked.includes(p.id)).every((p) => p.clip) ? (ticked.length === 1 ? "video" : "videos") : ticked.length === 1 ? "photo" : "photos";
  const pickedSay = ticked.length === 0 ? "Tap the ones to remove." : `${ticked.length} picked.`;

  async function pick(list: FileList | null) {
    if (!list?.length) return;
    // The mix filled up before this person came in: say so now, not after the wait.
    if (!photosFit) {
      setNote("This mix has no room for more photos.");
      if (input.current) input.current.value = "";
      return;
    }
    let videos = 0;
    let tooBig = 0;
    const all = [...list];
    const kept = all.filter((f) => {
      if (!isVideo(f)) return true;
      // No room for a video at all: the server would refuse it after the wait. How big a picked one is says little
      // now: it is made smaller before it is sent (src/photos/shrink.ts), and the server checks what is sent.
      if (!videosFit) return (tooBig++, false);
      return ++videos <= clipsLeft;
    });
    // Photos still on their way count: `room`, not `left`.
    const files = kept.slice(0, Math.max(0, room));
    const tooManyVideos = videos - Math.min(videos, clipsLeft);
    const overLimit = kept.length - files.length;
    // Both can happen at once (more videos than fit, and more than your photos left): say both.
    const notes = [
      tooBig > 0 && "There's no more room for videos in this mix. Photos still fit.",
      tooManyVideos > 0 &&
        `${tooManyVideos === 1 ? "One video" : `${tooManyVideos} videos`} didn't fit: ${clipsLeft === 0 ? "you've added all your videos" : `there's room for ${clipsLeft === 1 ? "one more" : clipsLeft} in this mix`}.`,
      overLimit > 0 && `${overLimit === 1 ? "One more" : `${overLimit} more`} didn't fit: you had ${Math.max(0, room)} left.`,
    ].filter(Boolean);
    setNote(notes.length ? notes.join(" ") : undefined);
    if (input.current) input.current.value = "";
    if (!files.length) return;
    if (onMap === undefined) {
      const metas = await Promise.all(files.filter((f) => !isVideo(f)).map(readMeta));
      const count = metas.filter((m) => m.lat !== undefined).length;
      if (count) return setAsking({ files, count });
    }
    void add(files, { onMap: !!onMap });
  }

  // Under the photos, where the eye is: "Adding 2 of 5…" while they go up, then the plain count. One place
  // that keeps its height, so nothing under it moves when the last one lands.
  // Done ones stay in the list until the last one lands: they count as finished, not as the one going up.
  const now = uploads.find(onItsWay);
  const progress = (() => {
    if (!now) return null;
    const total = uploads.length;
    const at = uploads.filter((u) => u.stage === "done" || u.stage === "failed").length + 1;
    const part = now.progress ?? (now.stage === "sending" ? 0.5 : 0.1);
    return (
      <div className="adding" role="status">
        {/* A video is made smaller on the phone first, which takes a while: the line says why. */}
        <p>{now.stage === "shrinking" ? "Getting your video ready…" : `Adding ${at} of ${total}…`}</p>
        <div className="bar">
          <span style={{ transform: `scaleX(${Math.round(((at - 1 + part) / total) * 100) / 100})` }} />
        </div>
      </div>
    );
  })();

  // One ink pebble: what this person does next. Everything else is a word. Once you're finished there is nothing
  // left for you to do unless you may start the show: the folded line says you're finished.
  const mainAction = open_ ? (
    state.photos.length > 0 && (
      <GoLink seed="go:play" href={`/m/${id}/show`}>
        {/* Both take the same place (the remote's on two lines), so a TV coming or going moves nothing under it. */}
        {PUT_ON_TV ? (
          <span className="swap">
            <span aria-hidden={screens > 0}>Play the mix</span>
            <span aria-hidden={screens === 0}>Open the remote</span>
          </span>
        ) : (
          "Play the mix"
        )}
      </GoLink>
    )
  ) : watcher ? null : !shown ? (
    // A mix that filled up before this person came in offers nothing to add: the count above says why.
    photosFit && (
      <Go seed="go:add" onClick={pickPhotos} disabled={left === 0}>
        Add photos
      </Go>
    )
  ) : !done ? (
    <Go seed="go:done" disabled={uploading} onClick={() => void client.dispatch("person.done", { done: true })}>
      I'm finished
    </Go>
  ) : maker ? (
    <Go seed="go:start" onClick={() => setStarting(true)}>
      Start the show
    </Go>
  ) : null;
  // Before the show, finished: your photos are folded away, not drawn at all (someone may be sharing their screen).
  const folded = done && !open_;
  // Your own pictures are only drawn once the mix is known to be current (live, or offline with what this device
  // has): a page opened from an older copy on this device mustn't show them for a moment before "finished" arrives.
  if (view.status === "live" || view.status === "offline") sureRef.current = true;
  const hold = !open_ && !sureRef.current;
  const meMember = people.find((m) => m.id === me);
  const mePerson = me ? personOf(state, me) : undefined;
  const youRow = !watcher && meMember && me && (
    <button className="you" onClick={() => setYou(true)} aria-label="You: your name, colour, picture and hello">
      <Splot seed={shapeFor(me)} color={colorFor(me)} size={60} face={{ spaceId: id, memberId: me, at: mePerson?.face }}>
        {initials(meMember.name)}
      </Splot>
      <span className="you-text">
        <bdi className="you-name">{meMember.name}</bdi>
        {/* Your hello is a surprise for the show: once you're finished (and may be sharing your screen) it's put away too. */}
        {folded ? (
          <span className="you-say">Finished</span>
        ) : mePerson?.hello ? (
          <span className="you-say">“{mePerson.hello}”</span>
        ) : (
          <span className="you-say you-ask">{mePerson?.face ? "Say hello to everyone" : "Add your picture and a hello"}</span>
        )}
      </span>
    </button>
  );
  // Whether a big screen is on says itself in the word that puts it there: both labels take the same place, so a TV
  // coming or going (or reloading) never moves what's around it.
  // Only whoever may start the show: the server makes a watch link for nobody else.
  const tvWord = PUT_ON_TV && maker && !watcher && (
    <button className="word" onClick={() => setOnTv(true)}>
      <span className="swap">
        <span aria-hidden={screens > 0}>Put it on the TV</span>
        <span aria-hidden={screens === 0}>It's on the TV</span>
      </span>
    </button>
  );
  // Who's in, how far each one is, and inviting: the others in a row that scrolls sideways (it never grows down,
  // so the photos and the main action stay where they are however many are in), "Invite" first, where it's seen.
  // Just made (nobody's count kept from a join screen): nobody else is in, known from the first frame, so the line
  // doesn't appear a moment later when the list comes and push the page down.
  const peopleLine = !others.length && (inList || waitingFor === 0) ? (
    maker && <span className="aside">Nobody else yet. Send them the link.</span>
  ) : others.length > 0 && (maker || watcher) ? (
    <span className="tnum">
      {finished} of {people.length} are finished.{watcher && screens > 0 ? " A big screen is waiting." : ""}
    </span>
  ) : others.length > 0 && done ? (
    <span>{hostNames.length ? `${joinNames(hostNames)} will start the show.` : "The show starts soon."}</span>
  ) : null;
  const strip = (watcher ? people : others);
  // Only whoever made the mix, and those they let start the show, bring people in (worker/index.ts, inviteRole).
  // Known from the first frame (the device keeps its role), so the row never gains or loses "Invite" under you.
  const invites = !watcher && maker;
  // A friend's row before the list has come (a new phone keeps no count from a join screen): one empty place, so
  // it has its height from the start, as the maker's does with "Invite" in it.
  const holdRow = !watcher && !invites && strip.length === 0 && waitingFor === 0;
  const whoIsIn = (
    <section aria-label="Who's in" className="who-in">
      <ul className="people">
        {invites && (
          <li>
            <button className="invite" onClick={() => setInviting(true)} aria-label="Invite friends">
              <Splot seed="invite" color="#f3f2f2" size={48} style={{ color: "var(--ink)" }}>
                <PlusIcon />
              </Splot>
              <span className="who">Invite</span>
            </button>
          </li>
        )}
        {strip.map((m) => {
          const fin = !!personOf(state, m.id).done;
          const n = photosOf(state, m.id).length;
          return (
            <li key={m.id} aria-label={`${m.name}: ${fin ? "finished" : `${n} added`}`}>
              <Splot seed={shapeFor(m.id)} color={colorFor(m.id)} size={48}>
                {fin ? <Check /> : n}
              </Splot>
              <bdi className="who" title={m.name}>
                {firstName(m.name)}
              </bdi>
            </li>
          );
        })}
        {Array.from({ length: waitingFor || (holdRow ? 1 : 0) }, (_, i) => (
          <li key={`wait${i}`} className="person-wait" aria-hidden>
            <span className="splot" style={{ width: 48, height: 48 }} />
            <span className="who">&nbsp;</span>
          </li>
        ))}
      </ul>
      {(peopleLine || tvWord || !watcher) && (
        <p className="people-line">
          {peopleLine}
          {tvWord}
        </p>
      )}
    </section>
  );
  const previewWord = shown > 0 && (
    <a className="word" {...link(`/m/${id}/preview`)}>
      Preview yours
    </a>
  );
  return (
    <main className={`screen${open_ ? " opened" : ""}${selecting ? " picking" : ""}`}>
      <header className="top">
        <a className="back" {...link("/")} aria-label="Home">
          <BackIcon />
        </a>
        {!watcher && (
          <button className="icon" aria-label="More" onClick={() => setMenu(true)}>
            <MoreIcon />
          </button>
        )}
      </header>
      <h1 className={space.title.length > 24 ? "long" : undefined}>{space.title}</h1>

      {/* Like a profile: you first, then who's in and inviting them, then your photos, then what you do next. */}
      <div className="mix-head">
        {youRow}
        {!open_ ? (
          whoIsIn
        ) : (
          // After the show has started: play it, straight away; the photos by person follow.
          <div className="end first">
            {mainAction}
            {!watcher && (
              <div className="words center">
                {maker && (
                  <button className="word" onClick={() => setInviting(true)}>
                    Invite friends
                  </button>
                )}
                {tvWord}
                <SavePhotos view={view} colorFor={colorFor} shapeFor={shapeFor} />
                <SaveVideo view={view} />
              </div>
            )}
          </div>
        )}
      </div>

      {!watcher && (
        <section aria-label="Your photos" className="mine-sec">
          <div className="photos-head">
            <h2 ref={mineHead} tabIndex={-1}>
              Your photos
            </h2>
            {/* "Select" comes in left of "Preview yours" (which is there from the first photo on its way), so that one
                doesn't move; "Cancel" takes its place while picking. */}
            <span className="photos-words">
              {pickable && (
                <button className="word" onClick={() => (picking ? stopPicking() : setPicking(true))}>
                  <span className="swap">
                    <span aria-hidden={selecting}>Select</span>
                    <span aria-hidden={!selecting}>Cancel</span>
                  </span>
                </button>
              )}
              {!open_ && !folded && previewWord}
            </span>
          </div>
          {/* Every place you may fill: your photos, then the empty ones, so you see what's missing. Once you're
              finished they fold away and aren't drawn at all; "I want to change something" brings them back. */}
          <Fold open={!folded}>
            <div className={`grid mine${selecting ? " picking" : ""}`}>
              {/* Picking: each of yours is a box to tick, your splot the tick. Ones still on their way can't be picked
                  (there's nothing to remove yet); they come in unticked when they land. */}
              {mine.map((p, i) => (
                <Tile
                  key={p.id}
                  spaceId={id}
                  photo={p}
                  hold={hold}
                  label={p.title ?? (selecting ? `${p.clip ? "Video" : "Photo"} ${i + 1}` : p.clip ? "Your video" : "Your photo")}
                  picked={selecting ? tickedIds.has(p.id) : undefined}
                  tick={
                    me && (
                      <Splot seed={shapeFor(me)} color={colorFor(me)} size={30}>
                        <Check />
                      </Splot>
                    )
                  }
                  onClick={() => (selecting ? tick(p.id) : setOpen(p.id))}
                />
              ))}
              {pending.map((u) => (
                <span key={u.id} className="tile tile-wait" aria-hidden />
              ))}
              {/* No empty places to fill in a mix that has no room for this person's photos: nothing to tap that would be refused. */}
              {Array.from({ length: photosFit ? Math.max(0, room) : 0 }, (_, i) =>
                i === 0 ? (
                  <button key="add" className="tile empty add" onClick={pickPhotos} aria-label={`Add photos, ${room} left`} inert={selecting || undefined}>
                    <PlusIcon />
                    Add
                  </button>
                ) : (
                  <button key={i} className="tile empty" onClick={pickPhotos} tabIndex={-1} aria-hidden inert={selecting || undefined} />
                ),
              )}
            </div>
          </Fold>
          {/* Under the photos: how many, then what you do next (beside it on a wide window). */}
          {/* While picking, what's under the photos rests (you can't finish half-way through picking). */}
          <div className="mine-foot" inert={selecting || undefined}>
          <div className="mine-say">
          <Fold open={!folded}>
            {progress ?? (
              <p className="count" role="status">
                {shown === 0 ? (
                  photosFit ? (
                    "Pick a few photos or short videos from your year. Nobody sees them until you all watch them together."
                  ) : (
                    "This mix has no room for more photos."
                  )
                ) : (
                  <>
                    <b>{mine.length === 1 ? "1 added." : `${mine.length} added.`}</b> {left > 0 ? `You can add ${left} more.` : "That's all you can add."}
                  </>
                )}
              </p>
            )}
            {shown === 0 && photosFit && (
              <p className="aside count-line">
                {clipsLeft === 0
                  ? "You've added all your videos. Photos still fit."
                  : videosFit
                    ? `Videos can be up to ${CLIP_MAX_SECONDS} seconds.`
                    : "There's no more room for videos in this mix. Photos still fit."}
              </p>
            )}
            {shown > 0 && !done && <p className="aside count-line">Tap a photo to say something about it.</p>}
          </Fold>
          <Fold open={folded}>
            <p className="count" role="status">
              <b>You're finished.</b> You added {mine.length}. Only you can see {mine.length === 1 ? "it" : "them"}.
            </p>
            <div className="words">
              <button className="word" onClick={() => void client.dispatch("person.done", { done: false })}>
                I want to change something
              </button>
              {previewWord}
            </div>
          </Fold>
          {uploads
            .filter((u) => u.stage === "failed")
            .map((u) => (
              <p key={u.id} className="say warn" role="alert">
                {plainError(u.error)}
                <button className="word" onClick={() => dismiss(u.id)}>
                  OK
                </button>
              </p>
            ))}
          {note && (
            <p className="say warn">
              {note}
              <button className="word" onClick={() => setNote(undefined)}>
                OK
              </button>
            </p>
          )}
          {view.rejected.map((r) => (
            <p className="say warn" key={r.id}>
              {plainRejection(r.reason)}
              <button className="word" onClick={() => void client.dismissRejected(r.id)}>
                OK
              </button>
            </p>
          ))}
          </div>
          {!open_ && (mainAction || (maker && !done && shown > 0)) && (
            <div className="end first">
              {mainAction}
              {maker && !done && shown > 0 && (
                <div className="words center">
                  <button className="word" onClick={() => setStarting(true)}>
                    Start the show
                  </button>
                </div>
              )}
            </div>
          )}
          </div>
          <input ref={input} type="file" accept={clipsLeft > 0 && videosFit ? "image/*,video/*" : "image/*"} multiple hidden onChange={(e) => void pick(e.target.files)} />
          {/* The bar while picking: how many, and Remove. It sits over the page's foot, so nothing on the page moves
              when picking starts or ends; it's there (hidden) from the first photo, so it only has to come up. */}
          {pickable && (
            <div className={`pick-bar${selecting ? " on" : ""}`} inert={!selecting || undefined}>
              <div className="pick-bar-in">
                <p className="pick-say tnum">{pickedSay}</p>
                <Go seed="go:remove-many" disabled={!ticked.length} onClick={() => setRemovingMany(true)}>
                  Remove
                </Go>
              </div>
            </div>
          )}
          <p className="sr-only" role="status">
            {selecting ? pickedSay : ""}
          </p>
        </section>
      )}

      {/* Everyone's photos once the show has started, those who left too (under the name they had): they are in the show. */}
      {open_ &&
        [...others, ...members.filter((m) => !isPresent(m))].map((m) => {
          const theirs = photosOf(state, m.id);
          if (!theirs.length) return null;
          return (
            <section key={m.id} className="section">
              <h2>
                <Splot seed={shapeFor(m.id)} color={colorFor(m.id)} size={30} />
                <bdi>{m.name}</bdi>
              </h2>
              <div className="grid">
                {theirs.map((p) => (
                  <Tile key={p.id} spaceId={id} photo={p} label={p.title ?? `${m.name}'s ${p.clip ? "video" : "photo"}`} onClick={() => setOpen(p.id)} />
                ))}
              </div>
            </section>
          );
        })}

      {starting && (
        <Tray title="Start the show?" onClose={() => setStarting(false)}>
          <div className="stack">
            <p>From now on everyone sees every photo. You can't take that back.</p>
            {finished < people.length && (
              <p className="aside">
                {people.length - finished === 1 ? "One person is" : `${people.length - finished} people are`} still adding.
              </p>
            )}
            <Go
              seed="go:start-it"
              onClick={() => {
                setStarting(false);
                // Into the show once the op is in this device's log, so the show's own view already has it.
                void Promise.resolve(client.dispatch("show.open", {})).then(() => navigate(`/m/${id}/show`));
              }}
            >
              Start it
            </Go>
          </div>
        </Tray>
      )}
      {removingMany && ticked.length > 0 && (
        <Tray title={ticked.length === 1 ? `Remove this ${tickedNoun}?` : `Remove ${ticked.length} ${tickedNoun}?`} onClose={() => setRemovingMany(false)}>
          <div className="stack">
            <p>{ticked.length === 1 ? "It comes out of the mix. You can't get it back." : "They come out of the mix. You can't get them back."}</p>
            <Go seed="go:remove-them" onClick={removeTicked}>
              {ticked.length === 1 ? "Remove it" : "Remove them"}
            </Go>
            <button className="word" style={{ alignSelf: "center" }} onClick={() => setRemovingMany(false)}>
              {ticked.length === 1 ? "Keep it" : "Keep them"}
            </button>
          </div>
        </Tray>
      )}
      {asking && (
        <Tray title="Show where they were taken?" onClose={() => setAsking(undefined)}>
          <div className="stack">
            <p>Your phone remembers where {asking.count === 1 ? "this photo was" : "these photos were"} taken. May we show the town on a map during the show?</p>
            <Go
              seed="go:map"
              onClick={() => {
                setOnMap(true);
                void add(asking.files, { onMap: true });
                setAsking(undefined);
              }}
            >
              Yes, show the town
            </Go>
            <button
              className="word"
              style={{ alignSelf: "center" }}
              onClick={() => {
                setOnMap(false);
                void add(asking.files, { onMap: false });
                setAsking(undefined);
              }}
            >
              No, keep it private
            </button>
          </div>
        </Tray>
      )}
      {openPhoto && canSee(state, openPhoto, me) && (openPhoto.by === me ? (
        <PhotoDetails
          key={openPhoto.id}
          view={view}
          photo={openPhoto}
          step={steps && steps.ids.length > 1 ? { at: steps.at, of: steps.ids.length } : undefined}
          onNext={() => setSteps((s) => (s && s.at + 1 < s.ids.length ? { ...s, at: s.at + 1 } : undefined))}
          onClose={() => setOpen(undefined)}
          onRemoved={toMineHead}
        />
      ) : <PhotoLarge spaceId={id} photo={openPhoto} by={nameOf(members, openPhoto.by, me)} byId={shapeFor(openPhoto.by)} color={colorFor(openPhoto.by)} onClose={() => setOpen(undefined)} />)}
      {onTv && <PutOnTv id={id} onClose={() => setOnTv(false)} />}
      {inviting && maker && <Invite id={id} me={space.me} title={space.title} onClose={() => setInviting(false)} />}
      {you && people.find((m) => m.id === me) && <YouTray view={view} me={people.find((m) => m.id === me)!} shape={shapeFor(me!)} people={people} onClose={() => setYou(false)} />}
      {menu && <MixMenu view={view} people={people} shape={me ? shapeFor(me) : ""} onMap={onMap} setOnMap={setOnMap} onClose={() => setMenu(false)} />}
    </main>
  );
}

const secsLabel = (n: number) => `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, "0")}`;
const LENGTHS = [
  { label: "Short", secs: 3 },
  { label: "Normal", secs: undefined },
  { label: "Long", secs: 12 },
] as const;

function PhotoDetails({ view, photo, step, onNext, onClose, onRemoved }: { view: MixView; photo: Photo; step?: { at: number; of: number }; onNext(): void; onClose(): void; onRemoved(): void }) {
  const [title, setTitle] = useState(photo.title ?? "");
  const [hasPos, setHasPos] = useState(photo.lat !== undefined);
  const [show, setShow] = useState<ShowPrefs>(photo.show ?? {});
  const [town, setTown] = useState<string>();
  const [more, setMore] = useState(false);
  // Removing asks once, in place of the rest of the tray: the picture stays, so you see which one.
  const [removing, setRemoving] = useState(false);
  const removeWord = useRef<HTMLButtonElement>(null);
  const ask = useRef<HTMLParagraphElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const clip = photo.clip;
  const vid = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (clip) void clipUrl(view.client.id, photo.id).then(setSrc, () => undefined);
  }, [clip, view.client.id, photo.id]);
  useEffect(() => {
    if (photo.lat === undefined || photo.lon === undefined) return;
    void nearestPlace({ lat: photo.lat, lon: photo.lon }).then((p) => setTown(p?.name), () => undefined);
  }, [photo.lat, photo.lon]);
  // Nothing said about it yet, and a keyboard at hand: straight into the words. On a phone the keyboard would come
  // up over the picture before it's seen, so there the tray itself has the focus.
  useEffect(() => {
    if (!photo.title && typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches) words.current?.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const last = !step || step.at + 1 >= step.of;

  function save(e?: FormEvent, next = false) {
    e?.preventDefault();
    const body = photoEdit(photo, { title, onMap: hasPos, show });
    if (body) void view.client.dispatch("photo.edit", body);
    if (next) onNext();
    else onClose();
  }
  function remove() {
    void view.client.dispatch("photo.remove", { id: photo.id });
    onRemoved();
    if (last) onClose();
    else onNext();
  }
  const set = (patch: Partial<ShowPrefs>) =>
    setShow((s) => {
      const out = { ...s, ...patch } as Record<string, unknown>;
      for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
      return out as ShowPrefs;
    });
  const fill = show.fit === "fill";
  function aim(e: React.MouseEvent<HTMLDivElement>) {
    if (!fill || removing) return;
    const r = e.currentTarget.getBoundingClientRect();
    set({ fx: Math.round(((e.clientX - r.left) / r.width) * 100) / 100, fy: Math.round(((e.clientY - r.top) / r.height) * 100) / 100 });
  }
  const from = show.from ?? 0;
  const to = show.to ?? clip?.secs ?? 0;
  const seek = (t: number) => {
    if (vid.current) vid.current.currentTime = t;
  };
  const kind = clip ? "video" : "photo";
  // The question gets the focus (a screen reader reads it), and on a short phone the tray scrolls just enough to
  // show "Remove it" and "Keep it" under the picture.
  const askNow = () => {
    const el = ask.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.parentElement?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const lettersLeft = TITLE_MAX - title.length;

  return (
    <Tray
      title={step ? `${step.at + 1} of ${step.of}` : clip ? "Your video" : "Your photo"}
      onClose={() => save()}
      action={
        // In the head, beside Close: seen the moment the tray opens, without scrolling. While it asks, its place is kept.
        <button ref={removeWord} type="button" className="word tray-word" onClick={() => (setRemoving(true), requestAnimationFrame(askNow))} aria-hidden={removing || undefined} tabIndex={removing ? -1 : undefined} style={removing ? { visibility: "hidden" } : undefined}>
          Remove
        </button>
      }
    >
      <form onSubmit={(e) => save(e, !last)} className="stack">
        <div className={`preview${fill && !removing ? " aiming" : ""}`} style={{ aspectRatio: `${photo.w || 4} / ${photo.h || 3}` }} onClick={aim}>
          {clip && src ? <video ref={vid} src={src} muted playsInline preload="metadata" /> : <Thumb spaceId={view.client.id} photoId={photo.id} />}
          {fill && <span className="focus" style={{ left: `${(show.fx ?? 0.5) * 100}%`, top: `${(show.fy ?? 0.5) * 100}%` }} />}
        </div>
        {/* The details and the question take the same place, one hidden: asking doesn't move the picture or the tray. */}
        <div className="in-turn">
          <div className="stack" aria-hidden={removing || undefined} inert={removing || undefined}>
            {/* The one thing to do here: say something about it. A line, not a form. */}
            <label className="field say-field">
              Say something about this one
              <textarea
                ref={words}
                value={title}
                onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
                onKeyDown={(e) => {
                  // One line of words: Enter is Done (or Next), as it was on the one-line field.
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Our first snow"
                maxLength={TITLE_MAX}
                rows={3}
                autoComplete="off"
                enterKeyHint={last ? "done" : "next"}
              />
              {/* Both take the same place, so the count coming in near the end moves nothing. */}
              <small className="aside swap">
                <span aria-hidden={lettersLeft <= 20}>Everyone sees it with the {kind} in the show.</span>
                <span aria-hidden={lettersLeft > 20}>{lettersLeft === 1 ? "1 letter left." : `${lettersLeft} letters left.`}</span>
              </small>
            </label>
            {hasPos && (
              <p className="words">
                <span className="aside">{town ? `On the map, near ${town}` : "On the map"}</span>
                <button type="button" className="word" onClick={() => setHasPos(false)}>
                  Take it off
                </button>
              </p>
            )}
            {!more ? (
              <button type="button" className="word quiet-more" onClick={() => setMore(true)}>
                More
              </button>
            ) : (
              <fieldset className="field">
                <legend>In the show</legend>
                <div className="choices">
                  <button type="button" className={!fill ? "on" : ""} aria-pressed={!fill} onClick={() => set({ fit: undefined, fx: undefined, fy: undefined })}>
                    Whole
                  </button>
                  <button type="button" className={fill ? "on" : ""} aria-pressed={fill} onClick={() => set({ fit: "fill" })}>
                    Fill the screen
                  </button>
                </div>
                {fill && <small className="aside">Tap the picture where it matters most.</small>}
                {!clip && (
                  <div className="choices">
                    {LENGTHS.map((l) => (
                      <button type="button" key={l.label} className={show.secs === l.secs ? "on" : ""} aria-pressed={show.secs === l.secs} onClick={() => set({ secs: l.secs })}>
                        {l.label}
                      </button>
                    ))}
                  </div>
                )}
                {!clip && <small className="aside tnum">{show.secs ?? SLIDE_SECONDS} seconds on screen</small>}
                {clip && (
                  <>
                    <label className="check">
                      <span>Play its sound</span>
                      <input type="checkbox" checked={!!show.sound} onChange={(e) => set({ sound: e.target.checked || undefined })} />
                    </label>
                    <label className="field">
                      <span className="words">
                        Starts at <span className="aside tnum">{secsLabel(from)}</span>
                      </span>
                      <input type="range" min={0} max={clip.secs} step={0.5} value={from} onChange={(e) => { const v = Math.min(Number(e.target.value), to - 1); set({ from: v || undefined }); seek(v); }} />
                    </label>
                    <label className="field">
                      <span className="words">
                        Ends at <span className="aside tnum">{secsLabel(to)}</span>
                      </span>
                      <input type="range" min={0} max={clip.secs} step={0.5} value={to} onChange={(e) => { const v = Math.max(Number(e.target.value), from + 1); set({ to: v >= clip.secs ? undefined : v }); seek(v); }} />
                    </label>
                  </>
                )}
              </fieldset>
            )}
            <div className="tray-foot">
              <Go seed="go:details">{last ? "Done" : "Next"}</Go>
            </div>
          </div>
          <div className="stack" aria-hidden={!removing || undefined} inert={!removing || undefined}>
            <p ref={ask} tabIndex={-1}>
              <b>Remove this {kind}?</b> You can't get it back.
            </p>
            <Go type="button" seed="go:remove" onClick={remove}>
              Remove it
            </Go>
            <button type="button" className="word" style={{ alignSelf: "center" }} onClick={() => (setRemoving(false), requestAnimationFrame(() => removeWord.current?.focus({ preventScroll: true })))}>
              Keep it
            </button>
          </div>
        </div>
      </form>
    </Tray>
  );
}

function ClipPlayer({ spaceId, photo }: { spaceId: string; photo: Photo }) {
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void clipUrl(spaceId, photo.id).then(setSrc, () => setFailed(true));
  }, [spaceId, photo.id]);
  if (failed) return <Thumb spaceId={spaceId} photoId={photo.id} size="full" />;
  return src ? <video src={src} controls autoPlay playsInline /> : <Thumb spaceId={spaceId} photoId={photo.id} size="full" />;
}

function PhotoLarge({ spaceId, photo, by, byId, color, onClose }: { spaceId: string; photo: Photo; by: string; byId: string; color: string; onClose(): void }) {
  const meta = [photo.place, photo.takenAt ? new Date(photo.takenAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : ""].filter(Boolean).join(" · ");
  return (
    <Tray title={photo.title ?? `From ${by}`} onClose={onClose}>
      <div className="preview" style={{ aspectRatio: `${photo.w || 4} / ${photo.h || 3}` }}>
        {photo.clip ? <ClipPlayer spaceId={spaceId} photo={photo} /> : <Thumb spaceId={spaceId} photoId={photo.id} size="full" />}
      </div>
      <p className="byline">
        <Splot seed={byId} color={color} size={30} />
        <span>
          <b>
            <bdi>{by}</bdi>
          </b>
          {meta && <span className="aside"> · {meta}</span>}
        </span>
      </p>
    </Tray>
  );
}

/**
 * The invite link for a mix: the one this device made for this person, while most of its day is left, or a new one.
 * One person may have 20 links that still work (spaces-kit 1.1.0), and opening Invite once per friend made one each time.
 */
const inviting = new Map<string, Promise<string>>();
function inviteUrl(id: string, me: string | undefined) {
  const key = `mm:invite:${id}`;
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? "null") as { url?: string; me?: string; expiresAt?: number } | null;
    if (kept?.url && kept.me === me && (kept.expiresAt ?? 0) - Date.now() > 20 * 60 * 60 * 1000) return Promise.resolve(kept.url);
  } catch {
    // Private window: a new link each time.
  }
  let made = inviting.get(id);
  if (!made) {
    made = createInvite(id, { kind: "group", role: "editor" }).then((r) => {
      try {
        localStorage.setItem(key, JSON.stringify({ url: r.url, me, expiresAt: r.invite.expiresAt }));
      } catch {
        // Nowhere to keep it.
      }
      return r.url;
    });
    inviting.set(id, made);
    void made.finally(() => inviting.delete(id)).catch(() => undefined);
  }
  return made;
}

function Invite({ id, me, title, onClose }: { id: string; me: string | undefined; title: string; onClose(): void }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    inviteUrl(id, me).then(setUrl, (e: unknown) => setError(linkRefusal(e)));
  }, [id, me]);
  return (
    <Tray title="Invite friends" onClose={onClose}>
      <div className="stack">
        <p>Anyone with this link can join and add photos. It works for a day.</p>
        {error ? <p className="warn">{error}</p> : <LinkBox url={url} title={title} />}
      </div>
    </Tray>
  );
}

/**
 * How many big screens are showing this mix right now: the status once, then the space's `screens` messages. Always
 * 0 while "Put it on the TV" is on hold (app.config.ts, PUT_ON_TV).
 */
function useScreens(id: string, client: SpaceClient<MixState> | undefined) {
  const [n, setN] = useState(0);
  useEffect(() => {
    // "Put it on the TV" on hold (app.config.ts): nothing to count, and no phone turns into a remote.
    if (!PUT_ON_TV) return;
    let live = true;
    mixStatus(id).then((s) => live && typeof s.screens === "number" && setN(s.screens), () => undefined);
    const off = client?.onAppMessage((data) => {
      if (isScreensMessage(data)) setN(data.n);
    });
    return () => {
      live = false;
      void off?.();
    };
  }, [id, client]);
  return n;
}

const mapKey = (id: string) => `mm:onmap:${id}`;
/** The person's answer to "put them on the map?" for this mix on this device: undefined until asked. */
function useMapChoice(id: string): [boolean | undefined, (v: boolean) => void] {
  const read = () => {
    try {
      const v = localStorage.getItem(mapKey(id));
      return v === null ? undefined : v === "1";
    } catch {
      return undefined;
    }
  };
  const [v, setV] = useState(read);
  const set = useCallback(
    (next: boolean) => {
      try {
        localStorage.setItem(mapKey(id), next ? "1" : "0");
      } catch {
        // Private window: it asks again next time.
      }
      setV(next);
    },
    [id],
  );
  return [v, set];
}

function MixMenu({ view, people, shape, onMap, setOnMap, onClose }: { view: MixView; people: Member[]; shape: string; onMap: boolean | undefined; setOnMap(v: boolean): void; onClose(): void }) {
  const [confirm, setConfirm] = useState<"end" | "leave">();
  const [transfer, setTransfer] = useState<string>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState(false);
  const role = view.space?.role;
  const owner = role === "owner";
  const maker = owner || role === "admin";
  const id = view.client.id;
  const title = view.space?.title ?? "Mix";
  const meId = view.space?.me;
  if (transfer)
    return (
      <Tray title="Use on another device" onClose={onClose}>
        <div className="stack">
          <p>Open this on your own other phone or computer within the hour. It works once.</p>
          <p className="aside">Whoever opens it is you in this mix. To bring someone else in, ask whoever made the mix to invite them.</p>
          <LinkBox url={transfer} title={title} />
        </div>
      </Tray>
    );
  const me = people.find((m) => m.id === meId);
  if (editing && me) return <YouTray view={view} me={me} shape={shape} people={people} onClose={onClose} />;
  const others = people.filter((m) => m.id !== meId && m.role !== "owner");
  const ends = disappears(readMixInfo(view.space?.info).expiresAt);
  return (
    <Tray title={title} onClose={onClose}>
      <div className="stack">
        {/* When it ends is for whoever runs the mix, and only here. */}
        {maker && ends && <p className="aside">{ends}.</p>}
        <div className="stack-words">
          {me && (
            <button className="word" onClick={() => setEditing(true)}>
              Your name, colour, picture and hello
            </button>
          )}
          <button
            className="word"
            onClick={() =>
              void createTransferLink({ spaceId: id }).then(
                (r) => setTransfer(r.url),
                (e: unknown) => setError(linkRefusal(e)),
              )
            }
          >
            Use on another device
          </button>
        </div>
        {error && <p className="warn">{error}</p>}
        <label className="check">
          <span>
            Put my photos on the map
            <small>For new photos that know where they were taken, to about a kilometre.</small>
          </span>
          <input type="checkbox" checked={!!onMap} onChange={(e) => setOnMap(e.target.checked)} />
        </label>
        {owner && others.length > 0 && !isOpen(view.state) && (
          <div className="stack-words">
            <p className="field">Who can start the show and invite</p>
            {others.map((m) => (
              <button key={m.id} className="word" onClick={() => void view.client.dispatch("member.role", { memberId: m.id, role: m.role === "admin" ? "editor" : "admin" })}>
                {m.role === "admin" ? `${firstName(m.name)} can start the show. Undo` : `Let ${firstName(m.name)} start the show too`}
              </button>
            ))}
          </div>
        )}
        <div className="stack-words">
          {!confirm && owner && (
            <button className="word" onClick={() => setConfirm("end")}>
              End the mix now
            </button>
          )}
          {!confirm && !owner && (
            <button className="word" onClick={() => setConfirm("leave")}>
              Leave this mix
            </button>
          )}
          {confirm === "end" && (
            <>
              <p>This deletes the mix and every photo in it, for everyone. You can't undo it.</p>
              <button className="word danger" onClick={() => void deleteSpace(id).then(() => forgetSpace(id)).then(() => navigate("/"))}>
                End it for everyone
              </button>
            </>
          )}
          {confirm === "leave" && (
            <>
              <p>Your photos stay in the mix. You'd need a new invite to come back.</p>
              <button className="word danger" onClick={() => void leaveSpace(id).then(() => navigate("/"))}>
                Leave it
              </button>
            </>
          )}
          <button className="word" onClick={() => void forgetSpace(id).then(() => navigate("/"))}>
            Remove from this device
          </button>
        </div>
      </div>
    </Tray>
  );
}

function YouTray({ view, me, shape, people, onClose }: { view: MixView; me: Member; shape: string; people: Member[]; onClose(): void }) {
  const id = view.client.id;
  const person = personOf(view.state, me.id);
  const resolved = personColors(view.state, people).get(me.id) ?? colorOf(view.state, me.id);
  const [name, setName] = useState(me.name);
  const [color, setColor] = useState(resolved);
  const [hello, setHello] = useState(person.hello ?? "");
  const [file, setFile] = useState<File>();
  const [fileUrl, setFileUrl] = useState<string>();
  const [aim, setAim] = useState({ x: 0.5, y: 0.5 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [colors, setColors] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  // Only colours nobody else has: everyone keeps their own (with more than eight people there may be none).
  const free = freeColors(view.state, people, me.id);
  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setFileUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (file) {
        const blob = await prepareFace(file, aim.x, aim.y);
        await uploadFace(id, blob);
        const at = Date.now();
        rememberFace(id, me.id, at, blob);
        await view.client.dispatch("person.face", { at });
      }
      if (name.trim() && name.trim() !== me.name) {
        void view.client.dispatch("member.name", { name: name.trim() });
        lastName.set(name.trim());
      }
      if (color !== resolved) void view.client.dispatch("person.color", { color });
      if (hello.trim() !== (person.hello ?? "")) void view.client.dispatch("person.hello", { text: hello.trim() });
      onClose();
    } catch (err) {
      const m = (err as Error).message;
      setError(/no such table/.test(m) ? "Pictures don't work on this server yet." : /fetch|network/i.test(m) ? "No connection. Check your internet and try again." : /room|for today|on the server|didn't answer/.test(m) ? plainError(m) : m);
      setBusy(false);
    }
  }
  // Move the picture in your splot: tap where your face is.
  function move(e: React.MouseEvent<HTMLElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    setAim({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
  }
  return (
    <Tray title="You" onClose={onClose}>
      <form onSubmit={(e) => void save(e)} className="stack">
        <div className="me-face">
          {fileUrl ? (
            <Splot seed={shape} color={color} size={176} className="face-crop" picture={{ src: fileUrl, ...aim }} onClick={move} role="img" aria-label="Your new picture" />
          ) : (
            <Splot seed={shape} color={color} size={176} face={{ spaceId: id, memberId: me.id, at: person.face }}>
              {initials(name || me.name)}
            </Splot>
          )}
          {fileUrl && <p className="aside">Tap where your face is to move it.</p>}
          <input ref={pickRef} type="file" accept="image/*" hidden onChange={(e) => (setFile(e.target.files?.[0]), setAim({ x: 0.5, y: 0.5 }))} />
          <div className="words center">
            <button type="button" className="word" onClick={() => pickRef.current?.click()}>
              {person.face || file ? "Choose another picture" : "Add a picture of yourself"}
            </button>
            {person.face && !file && (
              <button type="button" className="word" onClick={() => void removeFace(id).then(() => view.client.dispatch("person.face", { at: 0 }), () => setError("No connection. Try again."))}>
                Remove my picture
              </button>
            )}
          </div>
        </div>
        <label className="field">
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="given-name" autoCapitalize="words" autoCorrect="off" spellCheck={false} />
        </label>
        <label className="field">
          Say hello to everyone
          <textarea value={hello} onChange={(e) => setHello(e.target.value)} maxLength={GREETING_MAX} rows={3} placeholder="Merry Christmas everyone!" />
          <small className="aside">
            It appears in a speech bubble when the show starts. Nobody sees it before. {hello.length > GREETING_MAX - 30 ? `${GREETING_MAX - hello.length} letters left.` : ""}
          </small>
        </label>
        {colors ? (
          <ColorPick seed={shape} colors={free} value={color} onChange={setColor} />
        ) : (
          free.some((c) => c !== color) && (
            <button type="button" className="word quiet-more" onClick={() => setColors(true)}>
              Change your colour
            </button>
          )
        )}
        <div className="tray-foot">
          {error && <p className="warn">{error}</p>}
          <Go seed="go:you" disabled={busy || !name.trim()}>
            <span className="swap">
              <span aria-hidden={busy}>Done</span>
              <span aria-hidden={!busy}>Saving…</span>
            </span>
          </Go>
        </div>
      </form>
    </Tray>
  );
}

function Receive() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** The mix this device is in already, when the link was someone else's for it. */
  const [theirs, setTheirs] = useState<string>();
  async function take() {
    setBusy(true);
    try {
      const r = await acceptTransfer(location.href);
      // Someone else's link, opened on a phone that's in the mix already: refused, and nothing changed (spaces-kit 1.1.0).
      if (!r.added && r.otherMember.length) {
        setError("This link is for someone else in the mix. You're already in it on this device, and nothing has changed.");
        setTheirs(r.otherMember[0]);
        setBusy(false);
        return;
      }
      if (!r.added) throw new Error();
      history.replaceState(null, "", "/");
      navigate(`/m/${r.spaces[0]}`, true);
    } catch {
      setError("That link didn't work. It works once, for an hour. Make a new one on your other device.");
      setBusy(false);
    }
  }
  return (
    <main className="screen">
      <h1>Your mix, on this device too</h1>
      <p className="lede">This is for a link you made yourself. It adds your mix to this device, and the mix keeps working where you have it already.</p>
      {error && <p className="say warn">{error}</p>}
      <div className="end">
        {theirs ? (
          <GoLink seed="go:open" href={`/m/${theirs}`}>
            Open the mix
          </GoLink>
        ) : (
          <Go seed="go:receive" disabled={busy} onClick={() => void take()}>
            {busy ? "Adding it…" : "Add it here"}
          </Go>
        )}
      </div>
    </main>
  );
}

function Ended({ id, title }: { id: string; title: string }) {
  return (
    <main className="screen">
      <header className="top">
        <a className="back" {...link("/")} aria-label="Home">
          <BackIcon />
        </a>
      </header>
      <h1 className={title.length > 24 ? "long" : undefined}>{title} has ended</h1>
      <p className="lede">Its photos are gone from the server. You can remove it from this phone.</p>
      <div className="end">
        <Go seed="go:remove" onClick={() => void forgetSpace(id).then(() => navigate("/"))}>
          Remove it
        </Go>
      </div>
    </main>
  );
}

// ---- joining ----

/** The name's size in its splot, as a share of the splot's width: big for "Ben", smaller as it grows, then it wraps. */
function nameScale(name: string) {
  const n = nameLength(name);
  return n <= 3 ? 0.24 : n <= 5 ? 0.2 : n <= 7 ? 0.165 : n <= 9 ? 0.14 : n <= 12 ? 0.118 : n <= 18 ? 0.1 : n <= 26 ? 0.088 : 0.078;
}

/** A link for another person in a mix this device is in already. */
const someoneElses = (name?: string) => `This link is for someone else in the mix. You're already in it${name ? ` as ${name}` : ""}, and nothing has changed.`;

function Join({ spaceId, token }: { spaceId: string; token: string }) {
  const { preview, error, loading, accept } = useInvite(spaceId, token);
  const [name, setName] = useState(lastName.get);
  // The colour the mix will most likely hand you: the next in the list after everyone already in. Once you're in,
  // you keep it if nobody has it, or get the first free one (src/core/mix.ts, personColors).
  const [shift, setShift] = useState(0);
  const color = AVATAR_COLORS[((preview?.space?.members ?? 0) + shift) % AVATAR_COLORS.length]!;
  // Your splot, the one you keep once you're in (see `joinShape`).
  const [shape] = useState(() => joinShape(spaceId, true)!);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const nameRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const view = preview?.invite?.kind === "view";
  // The first invite this device opens tells what it's for before it asks for a name (src/app/Story.tsx).
  const [story, setStory] = useState(() => !storySeen());
  /** The join screen came after the story: it fades in instead of being there. */
  const [after, setAfter] = useState(false);

  // In the mix already, and the link is someone else's (another person's link for a new device of theirs): the
  // mix refuses it and nothing changes (spaces-kit 1.1.0). Said here, instead of opening the mix as if it had worked.
  const otherLink = preview?.status === "ok" && !!preview.member && !!preview.invite?.memberId && preview.invite.memberId !== preview.member.id;
  useEffect(() => {
    if (preview?.member && !otherLink) navigate(`/m/${spaceId}`, true);
  }, [preview?.member, otherLink, spaceId]);
  // A view link asks for nothing: there's no one joining.
  useEffect(() => {
    if (view && preview?.status === "ok") void accept().then(() => navigate(`/m/${spaceId}/show`, true), (e: Error) => setFailed(e.message));
  }, [view, preview?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <main className="screen" />;
  if (!preview || preview.status !== "ok" || !preview.space)
    return (
      <main className="screen">
        <h1>This link doesn't work</h1>
        <p className="lede">{preview && preview.status !== "ok" ? `It ${{ used: "was already used", revoked: "was turned off", expired: "has expired" }[preview.status]}.` : (error ?? "The mix may have ended.")} Ask for a new one.</p>
        <div className="end">
          <GoLink seed="go:home" href="/">
            Go home
          </GoLink>
        </div>
      </main>
    );
  if (view) return <main className="screen">{failed && <p className="say warn">{failed}</p>}</main>;
  if (otherLink)
    return (
      <main className="screen">
        <h1 className={preview.space.title.length > 24 ? "long" : undefined}>{preview.space.title}</h1>
        <p className="lede">{someoneElses(preview.member?.name)}</p>
        <div className="end">
          <GoLink seed="go:open" href={`/m/${spaceId}`}>
            Open the mix
          </GoLink>
        </div>
      </main>
    );
  if (story && !preview.member)
    return (
      <Story
        inviter={preview.invite?.invitedBy}
        title={preview.space.title}
        you={{ color, seed: shape }}
        onDone={() => {
          setStory(false);
          setAfter(true);
        }}
      />
    );

  async function join(e: FormEvent) {
    e.preventDefault();
    // Join is always ready (a pale one looks broken): without a name it says what's missing and goes to the field.
    if (!name.trim()) {
      setFailed("Type your name into your splot first.");
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      lastName.set(name.trim());
      keepColor(spaceId, color, preview?.space?.members ?? 0);
      await accept(name.trim());
      navigate(`/m/${spaceId}`, true);
    } catch (err) {
      setFailed(isOtherMember(err) ? someoneElses(err.member.name) : /space is full/.test((err as Error).message) ? "This mix is full." : (err as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className={`screen join${after ? " after-story" : ""}`}>
      <h1>{preview.space.title}</h1>
      <p className="lede">
        {preview.invite?.invitedBy ? `${preview.invite.invitedBy} invites you to share a few photos and short videos. ` : "You're invited to share a few photos and short videos. "}
        Everyone watches them together later.
      </p>
      <button type="button" className="word join-how" onClick={() => setStory(true)}>
        How it works
      </button>
      <form ref={formRef} onSubmit={join} className="join-form">
        <div className="join-you">
          <div className="join-stage">
          {/* You type your name into your own splot. A tap anywhere on it puts the caret there; it never changes
              the colour (that would fight with typing): that's the word under it. */}
          <Splot seed={shape} color={color} size="var(--sw)" className="join-splot" onClick={() => nameRef.current?.focus()}>
            <span className="name-in" data-value={name || "Your name"} style={{ ["--k" as string]: nameScale(name) }}>
              <textarea
                ref={nameRef}
                rows={1}
                value={name}
                onChange={(e) => (setName(e.target.value.replace(/[\r\n]+/g, " ")), setFailed(undefined))}
                onKeyDown={(e) => {
                  // The keyboard's Go joins; a name is one line.
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    formRef.current?.requestSubmit();
                  }
                }}
                placeholder="Your name"
                aria-label="Your name"
                autoComplete="given-name"
                autoCapitalize="words"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                maxLength={40}
              />
            </span>
          </Splot>
          <p className="join-under">
            <em className="quiet">This is you.</em>
            <button type="button" className="word" onClick={() => setShift((n) => n + 1)}>
              Another colour
            </button>
          </p>
          <Go seed="go:join" disabled={busy}>
            <span className="swap">
              <span aria-hidden={busy}>Join</span>
              <span aria-hidden={!busy}>Joining…</span>
            </span>
          </Go>
          {/* Under Join, where it pushes nothing: the answer comes a moment after the tap. */}
          <p className="say warn" role="status">
            {failed}
          </p>
          </div>
        </div>
      </form>
    </main>
  );
}

// ---- the show ----

function ShowRoute({ id, preview = false }: { id: string; preview?: boolean }) {
  const view = useSpace(id, mixReducer);
  const { space, state, members, client } = view;
  const me = space?.me;
  const watcher = !!space?.viewToken;
  const screens = useScreens(id, preview || watcher ? undefined : client);
  // A big screen that reloads is gone for a moment: the phone stays its remote meanwhile, instead of becoming the show.
  const screen = useHeld(screens > 0, SCREEN_GONE_MS);
  const [here, setHere] = useState(false);
  const live = useMemo<ShowLive>(
    () => ({
      // A big screen that only watches follows the show; it can't lead it (the server refuses a watcher's /live).
      send: (s) => void (watcher || sendLive(id, s).catch(() => undefined)),
      subscribe: (fn) => {
        const off = client.onAppMessage((data) => {
          if (!isLiveMessage(data) || (me && data.by === me)) return;
          // `sub` is the step inside a slide: on the title card, which person of the opening is on. Without it
          // a big screen would sit on the title while the remote walks through everyone.
          fn({
            slide: data.slide,
            photoId: data.photoId,
            playing: data.playing,
            ...(data.sub !== undefined ? { sub: data.sub } : {}),
            ...(data.auto !== undefined ? { auto: data.auto } : {}),
            ...(data.started !== undefined ? { started: data.started } : {}),
            ...(data.round !== undefined ? { round: data.round } : {}),
            by: nameOf(members, data.by),
          });
        });
        return () => void off();
      },
      onScreen: (fn) => {
        const off = client.onAppMessage((data) => isScreensMessage(data) && data.n > 0 && fn());
        return () => void off();
      },
    }),
    [id, client, me, members, watcher],
  );
  // In show order (the mix's choice, the same on every device), made again only when what they show changes: the
  // photo on screen must not start over because something else in the mix did.
  const slides = useMemo<ShowProps["slides"]>(
    () => showSlides(id, { photos: state.photos, colors: state.colors, order: state.order }, members, preview ? (me ?? "") : undefined),
    [id, state.photos, state.colors, state.order, members, preview, me],
  );
  if (view.status === "loading") return <main className="screen" />;
  if (!space) {
    navigate(`/m/${id}`, true);
    return null;
  }
  // Ended while this device was in the show: say so, on a phone and on the big screen alike.
  if (space.denied)
    return watcher ? (
      <main className="waiting">
        <h1>{space.title} has ended</h1>
        <p>Its photos are gone from the server.</p>
      </main>
    ) : (
      <Ended id={id} title={space.title} />
    );
  const open = isOpen(state);
  const people = members.filter(isPresent);
  const colors = personColors(state, [...people, ...members.filter((m) => !isPresent(m))]);
  const colorFor = (memberId: string) => colors.get(memberId) ?? colorOf(state, memberId);
  const faces = showFaces(id, state, members, open, me);
  // Before the show: a big screen waits; a member may only preview their own.
  if (!open && watcher && !preview) return <Waiting id={id} title={space.title} state={state} people={people} colorFor={colorFor} />;
  if (!open && !preview) {
    navigate(`/m/${id}`, true);
    return null;
  }
  // Whoever may start the show may change its order, before or during it.
  const host = space.role === "owner" || space.role === "admin";
  const props: ShowProps = {
    title: space.title,
    slides,
    order: state.order ?? "date",
    ...(host && !preview && !watcher ? { onOrder: (order) => void Promise.resolve(client.dispatch("show.order", { order })).catch(() => undefined) } : {}),
    people: people.map((m) => m.name),
    faces,
    expiresAt: readMixInfo(space.info).expiresAt,
    onExit: () => navigate(space.viewToken ? "/" : `/m/${id}`),
    ...(preview ? { preview: true } : { live }),
    // A device that only watches is the big screen; a member's phone, while a big screen is on, is its remote.
    ...(!preview && watcher ? { bigScreen: true } : {}),
    ...(!preview && !watcher && screen && !here ? { remote: true, onWatchHere: () => setHere(true) } : {}),
  };
  // One show from remote to full screen and back: where the group is in it stays.
  return <Show key={preview ? "preview" : "show"} {...props} />;
}

/** How long a big screen may be gone (a reload, a dropped connection) before its remote becomes the show again. */
const SCREEN_GONE_MS = 20_000;

/** `on`, and true for `ms` more after it turns false. */
function useHeld(on: boolean, ms: number) {
  const [held, setHeld] = useState(on);
  useEffect(() => {
    if (on) return setHeld(true);
    const t = setTimeout(() => setHeld(false), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on || held;
}

/** A big screen before the show: the mix's name, who's in with how many they've added, and who starts it. */
function Waiting({ id, title, state, people, colorFor }: { id: string; title: string; state: MixState; people: Member[]; colorFor(memberId: string): string }) {
  const maker = people.find((m) => m.role === "owner")?.name;
  const done = people.filter((m) => personOf(state, m.id).done).length;
  const size = people.length > 16 ? 56 : people.length > 8 ? 96 : 168;
  return (
    // A long name and a full mix (up to 30 people) step the type down: a TV can't scroll.
    <main className={`waiting${title.length > 24 ? " waiting-long" : ""}${people.length > 16 ? " waiting-crowd" : people.length > 8 ? " waiting-many" : ""}`}>
      <h1>{title}</h1>
      <ul>
        {people.map((m) => {
          const fin = !!personOf(state, m.id).done;
          return (
            <li key={m.id} className={fin ? "done" : ""} style={{ ["--s" as string]: `${size}px` }}>
              <span className="face-wrap">
                <Splot seed={shapeOf(state, m.id)} color={colorFor(m.id)} size={size} face={{ spaceId: id, memberId: m.id, at: personOf(state, m.id).face }} style={{ fontSize: size * 0.36 }}>
                  {initials(m.name)}
                </Splot>
                {fin && (
                  <Splot seed={`${m.id}:tick`} color="#201D1D" size="40%" className="tick" aria-hidden>
                    <Check />
                  </Splot>
                )}
              </span>
              <span className="who">
                <bdi>{m.name}</bdi>
                <span className="sub">{fin ? "Finished" : `${photosOf(state, m.id).length} added`}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p>
        <strong>
          {done} of {people.length} are finished.
        </strong>{" "}
        {maker ? `It starts when ${maker} starts it.` : "It starts when the show is started."}
      </p>
    </main>
  );
}
