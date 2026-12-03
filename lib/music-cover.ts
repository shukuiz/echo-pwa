export function musicCoverUrl(src: string, size: number) {
  try {
    const url = new URL(src);
    if (url.protocol !== "https:" || !/^(?:[a-z0-9-]+\.)+music\.126\.net$/i.test(url.hostname)) return src;
    url.searchParams.set("param", `${size}y${size}`);
    return url.href;
  } catch { return src; }
}
