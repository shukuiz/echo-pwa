import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";

const require = createRequire(import.meta.url);

export async function albumThumbnail(buffer, longEdge = 360, quality = 82) {
  // Use the Apache-licensed WASM codecs already shipped with the pinned Next release.
  const root = process.env.ECHO_ALBUM_NEXT_DIR;
  if (root && !isAbsolute(root)) throw new Error("ECHO_ALBUM_NEXT_DIR must be absolute");
  const fromNext = (name) => require(root ? join(root, "dist", name) : "next/dist/" + name);
  const { imageSize } = fromNext("compiled/image-size");
  const { width, height } = imageSize(buffer);
  if (!width || !height || width * height > 20_000_000) throw new Error("Unsupported image dimensions");
  const codec = fromNext("server/lib/squoosh/impl");
  const image = await codec.decodeBuffer(buffer);
  const scale = Math.min(1, longEdge / Math.max(image.width, image.height));
  const resized = scale < 1 ? await codec.resize({
    image, width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)),
  }) : image;
  return codec.encodeWebp(resized, { quality });
}
