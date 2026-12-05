export function squareImage(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!side || !ctx) throw new Error("图片裁剪失败");
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        const cropped = canvas.toDataURL("image/jpeg", 0.82);
        if (!cropped.startsWith("data:image/jpeg;base64,")) throw new Error("图片裁剪失败");
        resolve(cropped);
      } catch {
        reject(new Error("图片裁剪失败"));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("图片读取失败，请试试 JPEG 或 PNG")); };
    img.src = url;
  });
}
