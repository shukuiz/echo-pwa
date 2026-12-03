import { cssLimit, readTheme, type RoomTheme } from "./room-style";
import { roomStyles } from "./room-theme-css";
import { zipEntries, zipStore } from "./zip";

const folder = "echo-room-theme/";
export function themeJson(theme: RoomTheme) {
  const { name, colors, css } = readTheme(theme);
  return JSON.stringify({ format: "echo-room-theme", version: 1, name, colors, css }, null, 2);
}
export function themeFiles(theme: RoomTheme) {
  const styles = roomStyles(theme);
  const files = [{ name: "", text: "" }, { name: "theme.json", text: themeJson(theme) }, { name: "css/", text: "" },
    ...Object.entries(styles).map(([name, text]) => ({ name: "css/" + name, text })),
    ...["assets/", "assets/images/", "assets/fonts/"].map(name => ({ name, text: "" }))];
  return files.map(file => ({ ...file, name: folder + file.name }));
}
export const themeZip = (theme: RoomTheme) => new File([zipStore(themeFiles(theme))], "echo-room-theme.zip", { type: "application/zip" });

function parseThemeJson(text: string) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("theme.json 格式有误"); }
  if (data?.format !== "echo-room-theme" || data.version !== 1) throw new Error("无法识别这个版本的房间预设");
  return readTheme(data);
}
export async function importTheme(file: File): Promise<RoomTheme> {
  if (file.size > 2 * 1024 * 1024) throw new Error("请导入 2 MB 以内的预设");
  if (/\.json$/i.test(file.name)) return parseThemeJson(await file.text());
  if (!/\.zip$/i.test(file.name)) throw new Error("请选择 ZIP 或 theme.json");
  const entries = await zipEntries(file, name => [folder + "theme.json", "theme.json", folder + "css/custom.css", "css/custom.css"].includes(name), 2 * 1024 * 1024);
  const json = entries.filter(x => /(^|\/)theme\.json$/.test(x.name));
  if (json.length !== 1) throw new Error("目录中需要一份 theme.json");
  const theme = parseThemeJson(await json[0].blob.text());
  const custom = entries.find(x => x.name === json[0].name.replace(/theme\.json$/, "css/custom.css"));
  if (custom) {
    const css = await custom.blob.text();
    if (css.length > cssLimit) throw new Error("主题 CSS 过长");
    // Preserve the original editable formatting unless custom.css was edited after export.
    if (css !== roomStyles(theme)["custom.css"]) theme.css = css;
  }
  return theme;
}
export async function sendThemeFile(file: File) {
  const data = { files: [file] };
  if (navigator.share && navigator.canShare?.(data)) {
    try { await navigator.share(data); return; }
    catch (e) { if ((e as Error).name === "AbortError") return; }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
