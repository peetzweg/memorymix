// Scoped by _routes.json to /assets/*.mp4 only; the rest of memorymix.pages.dev stays static.
// Cloudflare Pages omits Accept-Ranges / 206 Partial Content on *.pages.dev static MP4 responses,
// which breaks Safari / iOS WebKit video playback and seeking. Stream slices without buffering.

function parseRange(header, total) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!m) return null;
  const [, rawStart, rawEnd] = m;
  if (rawStart === "" && rawEnd === "") return null;

  let start;
  let end;
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(rawStart);
    if (!Number.isSafeInteger(start) || start < 0 || start >= total) return null;
    if (rawEnd === "") {
      end = total - 1;
    } else {
      end = Number(rawEnd);
      if (!Number.isSafeInteger(end) || end < start) return null;
      if (end >= total) end = total - 1;
    }
  }
  return { start, end };
}

function sliceStream(body, start, end) {
  const reader = body.getReader();
  let pos = 0;
  let finished = false;

  return new ReadableStream({
    async pull(controller) {
      try {
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) {
            finished = true;
            controller.close();
            return;
          }
          const chunkStart = pos;
          const chunkEnd = pos + value.byteLength - 1;
          pos += value.byteLength;

          if (chunkEnd < start) continue;

          const s = Math.max(0, start - chunkStart);
          const e = Math.min(value.byteLength, end - chunkStart + 1);
          controller.enqueue(s === 0 && e === value.byteLength ? value : value.subarray(s, e));

          if (chunkEnd >= end) {
            finished = true;
            controller.close();
            await reader.cancel();
          }
          return;
        }
      } catch (err) {
        finished = true;
        controller.error(err);
      }
    },
    cancel(reason) {
      finished = true;
      return reader.cancel(reason);
    },
  });
}

let cachedSizes = null;

async function loadSizes(env, origin) {
  if (cachedSizes) return cachedSizes;
  try {
    const res = await env.ASSETS.fetch(new Request(`${origin}/video-sizes.json`));
    if (!res.ok) return {};
    const parsed = await res.json();
    cachedSizes = parsed && typeof parsed === "object" ? parsed : {};
    return cachedSizes;
  } catch {
    cachedSizes = null;
    return {};
  }
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    }

    const asset = await env.ASSETS.fetch(
      new Request(request.url, {
        method: "GET",
        headers: { "Accept-Encoding": "identity" },
      }),
    );

    if (!asset.ok || !asset.body) {
      return asset;
    }

    const url = new URL(request.url);
    let total = Number(asset.headers.get("Content-Length"));
    if (!Number.isSafeInteger(total) || total <= 0) {
      const sizes = await loadSizes(env, url.origin);
      total = Number(sizes[url.pathname]);
    }
    if (!Number.isSafeInteger(total) || total <= 0) {
      return asset;
    }

    const headers = new Headers();
    headers.set("Content-Type", asset.headers.get("Content-Type") || "video/mp4");
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    const etag = asset.headers.get("ETag");
    if (etag && !etag.startsWith("W/")) {
      headers.set("ETag", etag);
    }

    const rangeHeader = request.headers.get("Range");
    if (!rangeHeader) {
      headers.set("Content-Length", String(total));
      if (request.method === "HEAD") {
        await asset.body.cancel();
        return new Response(null, { status: 200, headers });
      }
      return new Response(asset.body, { status: 200, headers });
    }

    const range = parseRange(rangeHeader, total);
    if (!range) {
      await asset.body.cancel();
      headers.set("Content-Range", `bytes */${total}`);
      return new Response("Range Not Satisfiable", { status: 416, headers });
    }

    const length = range.end - range.start + 1;
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${total}`);
    headers.set("Content-Length", String(length));

    if (request.method === "HEAD") {
      await asset.body.cancel();
      return new Response(null, { status: 206, headers });
    }

    return new Response(sliceStream(asset.body, range.start, range.end), {
      status: 206,
      headers,
    });
  },
};
