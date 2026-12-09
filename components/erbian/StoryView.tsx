"use client";

import { useState } from "react";
import type { Story } from "@/lib/erbian/model";
import { editParagraphs, needsRework, readingSegments } from "@/lib/erbian/text";
import { cleanVoiceText } from "@/lib/voice-worldbook";
import type { PolishMode } from "@/lib/erbian/prompts";
import { storyLabels } from "@/lib/erbian/story";
import { Group, Row, Sheet, TitleBar, Toggle } from "./Controls";

export const storyText = (story: Story) => story.paragraphs.map(paragraph => paragraph.clean).join("\n\n");

export function StoryView({
  story, back, save, polish, rework, read, prepare, voiceConnection, canSpeak, canTone, bookend, setBookend, useWorldbook, setUseWorldbook, remove,
}: {
  story: Story;
  back: () => void;
  save: (story: Story) => void;
  polish: (mode: PolishMode) => void;
  rework: () => void;
  read: () => void;
  prepare: boolean;
  voiceConnection: string;
  canSpeak: boolean;
  canTone: boolean;
  bookend: boolean;
  setBookend: (value: boolean) => void;
  useWorldbook: boolean;
  setUseWorldbook: (value: boolean) => void;
  remove: () => void;
}) {
  const [editor, setEditor] = useState(false);
  const [menu, setMenu] = useState<"polish" | "options" | "delete">();
  const [draftTitle, setDraftTitle] = useState(story.title);
  const [draftText, setDraftText] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const segments = readingSegments(story.paragraphs);
  const textCount = Array.from(storyText(story)).length;
  const ttsCount = segments.reduce((sum, part) => sum + Array.from(part.spoken || part.clean).length, 0);

  function edit() {
    setDraftTitle(story.title); setDraftText(storyText(story)); setEditor(true);
  }

  function done() {
    const edited = editParagraphs(story.paragraphs, draftText);
    if (!edited.paragraphs.length) return;
    save({ ...story,
      title: cleanVoiceText(draftTitle).trim() || "未命名故事",
      paragraphs: edited.paragraphs.map((part, index) => edited.changed.includes(index) ?
        { ...part, needsTone: true } : part),
      progress: edited.changed.length || edited.paragraphs.length !== story.paragraphs.length ? undefined : story.progress,
      updatedAt: Date.now() });
    setEditor(false);
  }

  return <>
    <TitleBar title="看看再读" back={editor ? () => setEditor(false) : back}
      action={editor ? <button disabled={!draftText.trim()} onClick={done}>存好</button> : <button onClick={edit}>编辑</button>} />
    {editor ? <div className="eb-content">
      <label className="eb-field">标题<input value={draftTitle} maxLength={120} onChange={event => setDraftTitle(event.target.value)} /></label>
      <label className="eb-field">正文<textarea className="eb-edit-text" value={draftText} onChange={event => setDraftText(event.target.value)} /></label>
    </div> : <>
      <article className="eb-preview">
        <h2>{story.title}</h2>
        <div className="eb-small">{textCount.toLocaleString()} 字 · 约 {Math.max(1, Math.round(textCount / 200))} 分钟 · {storyLabels[story.source]}</div>
        <div className="eb-preview-tools">
          <button onClick={() => setMenu("polish")}>润色</button>
          <button onClick={() => setMenu("options")}>更多</button>
        </div>
        {needsRework(`${story.title}\n${storyText(story)}`) && <button className="eb-rework" onClick={rework}>要不要回炉</button>}
        {story.paragraphs.map((part, index) => <p key={index}>{part.clean}</p>)}
      </article>
      <section className="eb-preview-sheet" aria-label="朗读选项">
        <div className="eb-grabber" aria-hidden />
        <h2>开始朗读</h2>
        <Row label="声音" value={voiceConnection} />
        <Row label="分段" value={`${segments.length} 段`} />
        <Toggle label="按语音世界书加语气" value={useWorldbook} onChange={setUseWorldbook} disabled={!canTone} />
        {story.source === "import" && !story.bookended && <Toggle label="祂的开场和收尾" value={bookend} onChange={setBookend} />}
        {prepare ? <p className="eb-small">先用文字接口准备朗读稿，确认后再发给语音接口。</p>
          : <p className="eb-small">合成最多会向语音接口发送 {ttsCount.toLocaleString()} 字，已缓存的段落直接播放。</p>}
        <button className="eb-primary" disabled={!segments.length || (!canSpeak && !prepare)} onClick={read}>{prepare ? "准备朗读稿" : "开始朗读"}</button>
        {!canSpeak && !prepare && <p className="eb-small">请先接通 MiniMax 语音。</p>}
      </section>
    </>}
    {menu === "polish" && <Sheet title="润色" onClose={() => setMenu(undefined)}>
      <Group>
        <Row label="不动原文" value="默认" onClick={() => setMenu(undefined)} />
        <Row label="只整理标点段落" onClick={() => { setMenu(undefined); polish("punctuation"); }} />
        <Row label="读起来更顺" onClick={() => { setMenu(undefined); polish("flow"); }} />
        <Row label="只加语气" onClick={() => { setMenu(undefined); polish("tone"); }} />
      </Group>
    </Sheet>}
    {menu === "options" && <Sheet title="故事" onClose={() => setMenu(undefined)}>
      <Group>
        <Row label={copied ? "已复制" : "复制正文"} onClick={() => void navigator.clipboard.writeText(storyText(story)).then(() => { setCopied(true); setCopyError(false); }).catch(() => setCopyError(true))} />
        <Row label={story.favorite ? "取消收藏" : "收藏"} onClick={() => save({ ...story, favorite: !story.favorite })} />
        <Row label="删除故事" onClick={() => setMenu("delete")} />
      </Group>
      {copyError && <p role="alert">复制失败，可以在编辑器里选择正文。</p>}
    </Sheet>}
    {menu === "delete" && <Sheet title="删除这篇故事？" onClose={() => setMenu(undefined)}>
      <button className="eb-primary" onClick={() => { setMenu(undefined); remove(); }}>删除故事</button>
    </Sheet>}
  </>;
}
