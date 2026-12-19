import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { placeLabel, SpotMap } from "../map/SpotMap";
import { restCandidates, restKm } from "../map/rest";
import { biggestTowns, biggestTownsNow } from "../places";
import { Clip, useSrc, type VideoCtl } from "./media";
import { useClock } from "./clock";
import { nameSize, Person, seedOf, usePicture, type Face } from "./people";
import { overflows } from "./Opening";
import {
  boxTransform,
  DRIFT_EASE,
  geometryOf,
  MAP_FROM_KM,
  MAP_NAME_MIN_PX,
  MAP_TO_KM,
  MAP_WAIT_MS,
  MAP_ZOOM_MS,
  MARK_FADE_MS,
  PUSH_EASE,
  PUSH_MS,
  REDUCED_MS,
  SPOT_PLACE_PX,
  SPOT_TOWN_PX,
  timelineOf,
  type Stage,
  type Words,
} from "./plan";
import type { ShowSlide } from "./types";

/**
 * How close a place map ends, chosen per place (src/map/rest.ts): a city gets the close view, a village its region.
 * Known at once when the towns are loaded (the show loads them as it opens, warmSpotMap); else MAP_TO_KM until they
 * are, and a video waits for them.
 */
function useRestKm(at: { lat: number; lon: number } | undefined): number {
  const clock = useClock();
  const now = () => {
    if (!at) return MAP_TO_KM;
    const towns = biggestTownsNow(restCandidates(at), 400);
    return towns ? restKm(at, towns) : undefined;
  };
  const [km, setKm] = useState(now);
  useEffect(() => {
    if (km !== undefined || !at) return;
    let gone = false;
    clock.hold(biggestTowns(restCandidates(at), 400).then((t) => void (gone || setKm(restKm(at, t))), () => void (gone || setKm(MAP_TO_KM))));
    return () => void (gone = true);
  }, [at?.lat, at?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  return km ?? MAP_TO_KM;
}

/**
 * One photo (or video), start to finish, as plain animations made when it comes in (docs/mockups/round-2.css,
 * R1a, R1b, R5b and the two new cases), so pausing them and setting their time shows any moment:
 *
 *   fills, nothing to say: it fills the screen and drifts along the side that is cut off, there and back for as
 *     long as it stays; the person who added it is at the bottom left for two seconds.
 *   fills, something to say: it arrives whole in the right three quarters, its words (and a map for a new place)
 *     in the white quarter; then it takes the screen and pushes the words out; the person stays two seconds.
 *   whole, nothing to say: whole on black; the person two seconds.
 *   whole, something to say: whole on white with the words beside it; the white goes to black with the words.
 *
 * A video is the same with its still, and plays once it has the screen. It never drifts.
 */
export function PhotoSlide({
  slide,
  words: givenWords,
  face,
  stage,
  reduced,
  video,
}: {
  slide: ShowSlide;
  /** Null: nothing to say (or it was come back to, and fills at once). */
  words: Words | null;
  face: Face;
  stage: Stage;
  reduced: boolean;
  /** Left out: a slide on its way out, or a remote's copy. */
  video?: Omit<VideoCtl, "active"> & { current: boolean };
}) {
  const clock = useClock();
  const { thumb, full } = useSrc(slide);
  const pic = usePicture(face);
  const still = reduced || !!slide.clip;
  // By what they say, not by identity: the app may hand over the same photo and words as new objects (the mix
  // changed somewhere else, or the order did), and the photo must carry on, not start over.
  const slideKey = `${slide.id}|${slide.w}|${slide.h}|${slide.clip?.secs ?? ""}|${JSON.stringify(slide.show ?? null)}`;
  const wordsKey = JSON.stringify(givenWords);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const words = useMemo(() => givenWords, [wordsKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const g = useMemo(() => geometryOf(slide, stage, still), [slideKey, stage, still]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tl = useMemo(() => timelineOf(slide, words, reduced), [slideKey, words, reduced]);
  const { u } = stage;
  const shotRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [hasScreen, setHasScreen] = useState(!words);
  const night = g.fit === "whole";

  // The photo has the screen: a video may play.
  useEffect(() => {
    if (!words) return;
    const t = clock.setTimeout(() => setHasScreen(true), tl.screen);
    return () => clock.clearTimeout(t);
  }, [words, tl.screen, clock]);

  useLayoutEffect(() => {
    const shot = shotRef.current!;
    const D = tl.end + PUSH_MS * 2;
    const anims: Animation[] = [];
    const at = (t: number) => Math.min(1, t / D);
    const from = boxTransform(g.from, g.cover);
    const to = boxTransform(g.to, g.cover);
    if (words) {
      const intro = boxTransform(g.intro, g.cover);
      const take: Keyframe[] = reduced
        ? [{ offset: 0, transform: intro }, { offset: at(tl.white), transform: intro }, { offset: at(tl.white) + 1e-4, transform: from }, { offset: 1, transform: from }]
        : [
            { offset: 0, transform: intro },
            { offset: at(tl.white), transform: intro, easing: PUSH_EASE },
            { offset: at(tl.screen), transform: from },
            { offset: 1, transform: from },
          ];
      anims.push(shot.animate(take, { duration: D, fill: "both" }));
    }
    // The drift: there and back for as long as the photo is on screen, easing out of each end and into the next, so
    // it never stops short or jumps, however long people talk. It takes over from the arrival when it starts.
    if (from !== to)
      anims.push(
        shot.animate([{ transform: from }, { transform: to }], {
          duration: tl.leg,
          delay: tl.drift,
          easing: DRIFT_EASE,
          direction: "alternate",
          iterations: Infinity,
          fill: words ? "forwards" : "both",
        }),
      );
    if (words) {
      if (night || reduced) {
        // Whole: everything white is one sheet lying on the black, under the photo, and it goes in one step.
        anims.push(
          sheetRef.current!.animate(
            [
              { offset: 0, opacity: 1 },
              { offset: at(tl.white), opacity: 1, easing: PUSH_EASE },
              { offset: at(tl.screen), opacity: 0 },
              { offset: 1, opacity: 0 },
            ],
            { duration: D, fill: "both" },
          ),
        );
      } else {
        // Filling: the photo pushes the white part out to the left.
        const out = stage.portrait ? `translateX(${-stage.w}px)` : `translateX(${-(g.words.x + g.words.w + 24 * u)}px)`;
        anims.push(
          sheetRef.current!.animate(
            [
              { offset: 0, transform: "none" },
              { offset: at(tl.white), transform: "none", easing: PUSH_EASE },
              { offset: at(tl.screen), transform: out },
              { offset: 1, transform: out },
            ],
            { duration: D, fill: "both" },
          ),
        );
      }
    }
    anims.push(
      markRef.current!.animate(
        [
          { offset: 0, opacity: 1 },
          { offset: at(tl.mark), opacity: 1, easing: "ease-out" },
          { offset: at(tl.mark + MARK_FADE_MS), opacity: 0 },
          { offset: 1, opacity: 0 },
        ],
        { duration: D, fill: "both" },
      ),
    );
    return () => anims.forEach((a) => a.cancel());
  }, [g, tl, words, reduced, night, u, stage]);

  // The words fit their quarter: everything in them shrinks together until they do (the longest title and place).
  useLayoutEffect(() => {
    const el = wordsRef.current;
    if (!el) return;
    let k = 1;
    el.style.setProperty("--k", "1");
    for (let i = 0; i < 12 && overflows(el); i++) {
      k *= 0.92;
      el.style.setProperty("--k", k.toFixed(3));
    }
  }, [words, stage]);

  const toKm = useRestKm(words?.map);
  const markSize = 170 * u;
  const longTitle = (words?.title?.length ?? 0) > 40;
  const longPlace = (words?.place?.length ?? 0) > 40;
  // The map's window: bigger beside an upright photo, smaller when the words are very long.
  const mapSize = Math.min(longTitle && longPlace ? 300 * u : 440 * u, g.words.w - 8 * u, stage.portrait ? g.words.h * 0.42 : Infinity);
  // The map says what it shows (docs/big-screen.md, "The two maps"): the place's name is written on it at a plain
  // "here" mark, when it fits the window at couch size. The place line below the title says it either way.
  const placePx = Math.max(MAP_NAME_MIN_PX * 1.25, SPOT_PLACE_PX * u); // clearly bigger than the towns', on a phone too
  const onMap = !!(words?.map && words.place && placeLabel(words.place, placePx, mapSize, `map:${slide.id}`));
  const sheet = words && (
    <div ref={sheetRef} className={`show-sheet${night || reduced ? " show-sheet-whole" : ""}`} style={night || reduced ? undefined : { width: g.words.x + g.words.w + 24 * u }}>
      <div
        ref={wordsRef}
        className="show-words"
        style={{
          // On a phone turned sideways the notch and the home bar take a strip of the screen: the words and the
          // person keep out of it (the photo itself goes edge to edge).
          left: `max(${g.words.x}px, env(safe-area-inset-left, 0px))`,
          top: g.words.y,
          width: `calc(${g.words.w}px - max(0px, env(safe-area-inset-left, 0px) - ${g.words.x}px))`,
          height: `calc(${g.words.h}px - max(0px, env(safe-area-inset-bottom, 0px) - ${64 * u}px))`,
        }}
      >
        {words.map && (
          <div className="show-map-room" style={{ width: `calc(var(--k) * ${mapSize}px)`, height: `calc(var(--k) * ${mapSize}px)` }}>
            <SpotMap
              className="show-map"
              at={words.map}
              place={onMap ? words.place : undefined}
              placePx={placePx}
              namePx={Math.max(MAP_NAME_MIN_PX, SPOT_TOWN_PX * u)}
              seed={`map:${slide.id}`}
              size={mapSize}
              fromKm={MAP_FROM_KM}
              toKm={toKm}
              ms={reduced ? 0 : MAP_ZOOM_MS}
              delay={reduced ? 0 : PUSH_MS + MAP_WAIT_MS}
              fineAfter={(reduced ? REDUCED_MS : PUSH_MS) + 100}
            />
          </div>
        )}
        <div className="show-words-text">
          {words.chapter && <p className="show-chapter">{words.chapter}</p>}
          {words.title && (
            <h2 className="show-title" style={{ fontSize: `calc(var(--k) * ${(longTitle ? 46 : 68) * u}px)` }}>
              <bdi>{words.title}</bdi>
            </h2>
          )}
          {words.place && (
            <p className="show-place" style={{ fontSize: `calc(var(--k) * ${(longPlace ? 33 : 44) * u}px)` }}>
              <bdi>{words.place}</bdi>
            </p>
          )}
          <p className="show-who" style={{ height: markSize, paddingLeft: pic ? markSize + 34 * u : 0, fontSize: `calc(var(--k) * ${nameSize(face.name, g.words.w - markSize - 34 * u, 50 * u, 3)}px)` }}>
            {pic && <bdi>{face.name}</bdi>}
          </p>
        </div>
      </div>
    </div>
  );
  return (
    <div className={`show-photo${night ? " show-night" : ""}`} aria-label={slide.title ?? `Photo by ${slide.by}`} role="img">
      {(night || reduced) && sheet}
      <div ref={shotRef} className="show-shot" style={{ width: g.cover.w, height: g.cover.h, transform: boxTransform(words ? g.intro : g.from, g.cover) }}>
        {thumb && !full && <img className="show-media" src={thumb} alt="" draggable={false} />}
        {full && <img className="show-media show-full" src={full} alt="" draggable={false} />}
        {slide.clip && video && <Clip slide={slide} ctl={{ ...video, active: video.current && hasScreen }} />}
      </div>
      {!(night || reduced) && sheet}
      <span ref={markRef} className="show-mark" style={{ left: `max(${64 * u}px, env(safe-area-inset-left, 0px))`, bottom: `max(${64 * u}px, env(safe-area-inset-bottom, 0px))` }}>
        <Person face={face} size={markSize} src={pic} label key={seedOf(face)} />
      </span>
    </div>
  );
}
