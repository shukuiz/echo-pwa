export function isUnnamedSticker(value: string) {
  const name = value.trim().replace(/[_-]+/g, " ");
  if (!name || /^[\d\s]+$/.test(name) || /^[a-f\d]{12,}$/i.test(name.replace(/\s/g, ""))) return true;
  if (/^(?:img|image|dsc|dscn|pxl|mvimg|wx camera|screenshot|giphy|tenor|sticker|photo)(?:\s*\d[\d ]*)?$/i.test(name)) return true;
  const parts = name.replace(/\b(?:img|image|dsc|pxl|photo)\s*\d+\b/gi, "").trim().split(/\s+/);
  const mixedCase = (token: string) => /[a-z]/.test(token) && /[A-Z]/.test(token);
  const random = (token: string) => /^[a-z\d]{10,}$/i.test(token) &&
    (/[a-z]\d+[a-z]/i.test(token) || /\d/.test(token) && mixedCase(token) || /^[a-z]{14,}$/i.test(token) && /[^aeiouy]{7}/i.test(token) || mixedCase(token) && !/^(?:[A-Z][a-z]+){2,}$/.test(token) && /[A-Z].*[A-Z]/.test(token) && /[a-z].*[A-Z]/.test(token));
  return parts.some(random) && parts.every((token) =>
    random(token) || /^\d+$/.test(token) || /^[a-z\d]{3,}$/i.test(token) && /\d/.test(token) && mixedCase(token));
}

export type StickerMetadata = { name: string; tags: string[]; manualName?: boolean; manualTags?: boolean };
export type MetadataFields = Record<string, unknown>;

export function stickerMetadata(value: MetadataFields, fallback = "", preserveName = false): StickerMetadata {
  const [name, ...embedded] = (typeof value.name === "string" ? value.name : fallback).split("|");
  const tags = [...embedded, value.tags, value.keywords, value.description].flatMap((entry) => {
    const values = Array.isArray(entry) ? entry : [entry];
    return values.flatMap((tag) => typeof tag === "string" ? tag.split(/[,，、;；]/u) : []);
  }).map((tag) => tag.trim().slice(0, 40)).filter(Boolean);
  const explicit = preserveName || embedded.length > 0 || value.manualName === true;
  const cleanName = name.trim().slice(0, 50);
  return {
    name: explicit || !isUnnamedSticker(cleanName) ? cleanName : "",
    tags: [...new Set(tags)].slice(0, 12),
    manualName: explicit && !!cleanName || undefined,
    manualTags: value.manualTags === true || undefined,
  };
}
