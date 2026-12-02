import { APPIDS, cleanHomeItems } from "./beauty-data";
import { decodeIconPreset, encodeIconPreset, type AppIcon, type IconPreset } from "./desktop";
import { delBlobs, downscale, getBlob, putBlob } from "./idb";

function readImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("无法打开这张图片")); };
    img.src = url;
  });
}

export async function squareIcon(file: Blob, crop = true) {
  const image = await readImage(file);
  const canvas = document.createElement("canvas");
  const size = 192;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法裁剪图片");
  const scale = size / (crop ? Math.min(image.width, image.height) : Math.max(image.width, image.height));
  const w = image.width * scale, h = image.height * scale;
  ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("无法保存图片")), "image/webp", 0.86);
  });
}

export async function storeIcon(blob: Blob) {
  const key = "desk-icon:" + crypto.randomUUID();
  await putBlob(key, blob);
  return key;
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function storeDesktopWallpaper(file: Blob) {
  await readImage(file);
  const key = "wp:" + crypto.randomUUID();
  await putBlob(key, await downscale(file, 1600, 0.86));
  return key;
}

export async function exportDesktopPreset(preset: IconPreset, wallpaper?: string) {
  const images = new Map<string, string>();
  for (const icon of Object.values(preset.icons)) {
    if (!icon.image || images.has(icon.image)) continue;
    const blob = await getBlob(icon.image);
    if (blob) images.set(icon.image, await dataUrl(blob));
  }
  if (wallpaper) {
    const blob = await getBlob(wallpaper);
    if (blob) images.set(wallpaper, await dataUrl(blob));
  }
  return encodeIconPreset({ ...preset, wallpaper }, images);
}

export async function importDesktopPreset(file: File): Promise<IconPreset> {
  if (file.size > 5_000_000) throw new Error("请选择 5 MB 以内的图标预设");
  const preset = decodeIconPreset(await file.text(), APPIDS, cleanHomeItems);
  const added: string[] = [];
  try {
    for (const icon of Object.values(preset.icons) as AppIcon[]) {
      if (!icon.image) continue;
      const blob = await (await fetch(icon.image)).blob();
      icon.image = await storeIcon(await squareIcon(blob));
      added.push(icon.image);
    }
    if (preset.wallpaper) {
      preset.wallpaper = await storeDesktopWallpaper(await (await fetch(preset.wallpaper)).blob());
      added.push(preset.wallpaper);
    }
  } catch (error) {
    await delBlobs(added);
    throw error;
  }
  return { ...preset, id: crypto.randomUUID() };
}
