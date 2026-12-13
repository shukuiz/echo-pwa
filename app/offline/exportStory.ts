import { storyLines, type Session } from "./api";

export function download(data: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
export async function exportStory(s: Session, type: string) {
  const lines = storyLines(s, "");
  const text = lines.map((l) => l.speaker + "　" + l.text).join("\n\n");
  if (type === "长图") {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    const ctx = canvas.getContext("2d")!;
    const rows = text.split("\n").flatMap((row) => row.match(/.{1,23}/gu) || [""]);
    for (let n = 0; n < rows.length; n += 250) {
      const part = rows.slice(n, n + 250);
      canvas.height = part.length * 52 + 200;
      ctx.fillStyle = "#101014";
      ctx.fillRect(0, 0, 900, canvas.height);
      ctx.fillStyle = "#eee9df";
      ctx.font = "36px OfflineSong,serif";
      ctx.fillText(s.title, 60, 82, 780);
      ctx.font = "31px OfflineSong,serif";
      part.forEach((row, i) => ctx.fillText(row, 60, 166 + i * 52, 780));
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
      if (blob) download(blob, s.title + "-" + (1 + n / 250) + ".png");
    }
  } else {
    const st = [
      { user_name: "你", character_name: s.name, create_date: new Date(s.created).toISOString() },
      ...lines.map((l) => ({
        name: l.speaker === "你" ? "你" : s.name,
        is_user: l.speaker === "你",
        is_system: false,
        mes: l.original ?? l.text,
        ...(l.index !== undefined && l.speaker !== "你"
          ? {
              swipes: s.turns[l.index].versions.map((v) => v.text),
              swipe_id: s.turns[l.index].version,
            }
          : {}),
      })),
    ];
    download(
      new Blob([type === "txt" ? text : st.map((x) => JSON.stringify(x)).join("\n")], { type: "text/plain" }),
      s.title + "." + type,
    );
  }
}
