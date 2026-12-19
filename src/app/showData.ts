import { isPresent, type Member } from "spaces-kit/protocol";
import { colorOf, inShowOrder, personColors, personOf, photosOf, shapeOf, type MixState } from "../core/mix";
import { clipUrl, faceUrl, photoUrl } from "../photos/remote";
import type { ShowProps } from "../show/types";

/**
 * What the show is made of, from the mix: its slides in the mix's order and its people. One place for it, so the
 * show on a screen (App.tsx, ShowRoute) and the show made into a video (Film.tsx) are the same show.
 */

export const nameOf = (members: Member[], id: string, me?: string) => (id === me ? "You" : (members.find((m) => m.id === id)?.name ?? "Someone"));

/** In show order (the mix's choice, the same on every device). `only`: one person's photos (a preview). */
export function showSlides(id: string, state: Pick<MixState, "photos" | "colors" | "order">, members: Member[], only?: string): ShowProps["slides"] {
  const everyone = [...members.filter(isPresent), ...members.filter((m) => !isPresent(m))];
  const colors = personColors({ colors: state.colors }, everyone);
  const photos = only ? state.photos.filter((p) => p.by === only) : state.photos;
  return inShowOrder(photos, state.order, id).map((p) => ({
    id: p.id,
    title: p.title,
    place: p.place,
    lat: p.lat,
    lon: p.lon,
    takenAt: p.takenAt,
    by: nameOf(members, p.by),
    byId: p.by,
    color: colors.get(p.by) ?? colorOf({ colors: state.colors }, p.by),
    w: p.w,
    h: p.h,
    load: (size) => photoUrl(id, p.id, size),
    clip: p.clip ? { secs: p.clip.secs, type: p.clip.type, load: () => clipUrl(id, p.id) } : undefined,
    show: p.show,
  }));
}

/**
 * Everyone still in the mix, with their colour, shape, picture and greeting. A greeting is part of the show: before
 * it opens, only its writer's own preview carries it (`open` false, `me` the writer).
 */
export function showFaces(id: string, state: MixState, members: Member[], open: boolean, me?: string): NonNullable<ShowProps["faces"]> {
  const people = members.filter(isPresent);
  const colors = personColors(state, [...people, ...members.filter((m) => !isPresent(m))]);
  const colorFor = (memberId: string) => colors.get(memberId) ?? colorOf(state, memberId);
  // `count` by member, not by name: two people can both be called Anna.
  return people.map((m) => {
    const p = personOf(state, m.id);
    return {
      id: m.id,
      shape: shapeOf(state, m.id),
      name: m.name,
      color: colorFor(m.id),
      count: photosOf(state, m.id).length,
      ...(p.face ? { picture: () => faceUrl(id, m.id, p.face!) } : {}),
      ...(p.hello && (open || m.id === me) ? { hello: p.hello } : {}),
    };
  });
}
