import type { Photo, ShowPrefs } from "../core/mix";

/**
 * What changed in a photo's tray, as a `photo.edit` body, or nothing when nothing did (closing the tray then writes
 * no op). Where and when a photo was taken aren't offered there: they come from the photo itself or not at all, so
 * they are never sent, except taking it off the map: that clears the pin and the town named from it, so neither
 * is shown to anyone. The words are one line: runs of spaces and line breaks become
 * one space, and empty clears them.
 */
export function photoEdit(photo: Pick<Photo, "id" | "title" | "lat" | "show">, now: { title: string; onMap: boolean; show: ShowPrefs }): Record<string, unknown> | undefined {
  const body: Record<string, unknown> = { id: photo.id };
  const title = now.title.replace(/\s+/g, " ").trim();
  if (title !== (photo.title ?? "")) body.title = title || null;
  if (!now.onMap && photo.lat !== undefined) Object.assign(body, { lat: null, lon: null, place: null });
  if (JSON.stringify(now.show) !== JSON.stringify(photo.show ?? {})) body.show = Object.keys(now.show).length ? now.show : null;
  return Object.keys(body).length > 1 ? body : undefined;
}

/** The ones still ticked that are still yours: one removed meanwhile (on another device) drops out. */
export const stillPicked = (picked: ReadonlySet<string>, mine: readonly Pick<Photo, "id">[]) => mine.filter((p) => picked.has(p.id)).map((p) => p.id);
