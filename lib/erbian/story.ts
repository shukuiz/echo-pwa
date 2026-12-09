import { paragraphsFromText } from "./text";
import type { ReadingSegment, Story } from "./model";

export function newStory(source: Story["source"], title: string, paragraphs: ReadingSegment[]): Story {
  const now = Date.now();
  return { id: crypto.randomUUID(), title: title.trim() || "未命名故事", source, paragraphs,
    favorite: false, draft: true, createdAt: now, updatedAt: now };
}

export function importedStory(text: string, title = "") {
  return newStory("import", title, paragraphsFromText(text));
}

export const storyLabels: Record<Story["source"], string> = {
  import: "我的导入", written: "祂写的", mixed: "随机拼的",
};
