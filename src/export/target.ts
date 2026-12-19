import type { StreamTargetChunk } from "mediabunny";

/**
 * Where a video is written while it is made, so the whole of it never sits in memory: straight into a file the
 * person chose, where the browser lets a page do that (Chrome and Edge on a computer), or else into the browser's
 * own storage for this site (OPFS), from where it is handed over as a download once it is finished.
 */
export interface VideoTarget {
  writable: WritableStream<StreamTargetChunk>;
  /** The person chose the file: it is already where they wanted it. */
  chosen?: string;
  /** Hand the finished file over (a download), when it wasn't written to a file the person chose. */
  done(name: string): Promise<void>;
  /** Stopped or failed: nothing is left behind. */
  discard(): Promise<void>;
}

type SavePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;

export const canPickFile = () => typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function";

/** Ask where to save it. Call it straight from the press. Undefined: the person closed the dialog. */
export async function pickVideoFile(name: string): Promise<FileSystemFileHandle | undefined> {
  try {
    return await (window as unknown as { showSaveFilePicker: SavePicker }).showSaveFilePicker({ suggestedName: name, types: [{ description: "Video", accept: { "video/mp4": [".mp4"] } }] });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") return undefined;
    throw e;
  }
}

export async function fileTarget(handle: FileSystemFileHandle): Promise<VideoTarget> {
  const w = await handle.createWritable();
  return {
    writable: w as unknown as WritableStream<StreamTargetChunk>,
    chosen: handle.name,
    done: async () => {},
    discard: async () => {
      await w.abort().catch(() => undefined);
      // The empty file the dialog made.
      await (handle as { remove?(): Promise<void> }).remove?.().catch(() => undefined);
    },
  };
}

const OPFS_NAME = "memory-mix-video.mp4";

export async function storageTarget(): Promise<VideoTarget> {
  const dir = await navigator.storage.getDirectory();
  // One at a time: the last one's file goes.
  await dir.removeEntry(OPFS_NAME).catch(() => undefined);
  const handle = await dir.getFileHandle(OPFS_NAME, { create: true });
  const w = await handle.createWritable();
  return {
    writable: w as unknown as WritableStream<StreamTargetChunk>,
    done: async (name) => {
      const file = await handle.getFile();
      const url = URL.createObjectURL(file);
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    discard: async () => {
      await w.abort().catch(() => undefined);
      await dir.removeEntry(OPFS_NAME).catch(() => undefined);
    },
  };
}
