"use client";

import { useState } from "react";
import type { Progress, Story } from "@/lib/erbian/model";
import { storyLabels } from "@/lib/erbian/story";
import { readingSegments } from "@/lib/erbian/text";
import type { SavedMix } from "@/lib/erbian/db";
import { Group, Icon, RoleAvatar, Row } from "./Controls";

export function StoryRow({ story, open }: { story: Story; open: (story: Story) => void }) {
  const size = story.paragraphs.reduce((sum, part) => sum + part.clean.length, 0);
  return <button className="eb-row eb-story-row" onClick={() => open(story)}>
    <span><strong>{story.title}</strong><small>{story.draft ? "草稿 · 未读过" : `${storyLabels[story.source]} · 约 ${Math.max(1, Math.round(size / 200))} 分钟`}</small></span>
    {story.favorite && <span className="eb-value" aria-label="已收藏"><Icon name="heart" size={18} /></span>}
    <span className="eb-chevron" aria-hidden />
  </button>;
}

const filters = ["全部", "我的导入", "祂写的", "随机拼的", "草稿", "素材库"] as const;
export function Shelf({ stories, materials, add, open, openMix, deleteMix }: {
  stories: Story[]; materials: SavedMix[]; add: () => void; open: (story: Story) => void;
  openMix: (mix: SavedMix) => void; deleteMix: (mix: SavedMix) => void;
}) {
  const [filter, setFilter] = useState<typeof filters[number]>("全部");
  const [search, setSearch] = useState("");
  const keyword = search.trim().toLocaleLowerCase();
  const drafts = stories.filter(story => story.draft).length;
  const matching = stories.filter(story => (filter === "全部" || (filter === "草稿" ? story.draft : storyLabels[story.source] === filter)) &&
    (!keyword || story.title.toLocaleLowerCase().includes(keyword) || story.paragraphs.some(part => part.clean.toLocaleLowerCase().includes(keyword))));
  const cards = materials.filter(mix => !keyword || mix.rows.some(row => row.value.toLocaleLowerCase().includes(keyword)));
  return <>
    <div className="eb-large-heading"><h1>书架</h1><button aria-label="导入故事" onClick={add}><Icon name="plus" /></button></div>
    <label className="eb-search"><Icon name="search" size={16} /><input type="search" aria-label="搜索" placeholder="搜索" value={search} onChange={event => setSearch(event.target.value)} /></label>
    <div className="eb-chips" aria-label="书架分类">
      {filters.map(item => <button key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}{item === "草稿" && drafts > 0 ? ` ${drafts}` : ""}</button>)}
    </div>
    {filter === "素材库" ? cards.length > 0 ? <Group>
      {cards.map(mix => <div className="eb-material-row" key={mix.id}>
        <Row label={mix.rows[0]?.value || "设定卡"} value={mix.style} onClick={() => openMix(mix)} />
        <button className="eb-icon-button" aria-label={`删除${mix.rows[0]?.value || "设定卡"}`} onClick={() => deleteMix(mix)}><Icon name="trash" size={18} /></button>
      </div>)}
    </Group> : <p className="eb-empty">{keyword ? "没有找到相符的设定卡。" : "随机拼出的设定卡可以存到这里。"}</p>
      : matching.length > 0 ? <Group footer="只保存在这台设备上。">
        {matching.map(story => <StoryRow key={story.id} story={story} open={open} />)}
      </Group> : <p className="eb-empty">{keyword ? "没有找到相符的故事。" : "选一篇想听的故事，就会出现在这里。"}</p>}
  </>;
}

export function ListenHome({ name, avatar, voice, latest, stories, choose, settings, open, resume, sources }: {
  name: string; avatar: string; voice: string; latest?: Story & { progress: Progress };
  stories: Story[]; choose: () => void; settings: () => void; open: (story: Story) => void; resume: (story: Story) => void;
  sources: { icon: React.ReactNode; title: string; caption: string; open: () => void }[];
}) {
  const recent = stories.filter(story => story.id !== latest?.id).slice(0, 3);
  const total = latest ? readingSegments(latest.paragraphs).length : 0;
  return <>
    <div className="eb-large-heading"><h1>耳边</h1></div>
    <Group>
      <button className="eb-row eb-role-card" onClick={settings}>
        <RoleAvatar name={name} avatar={avatar} />
        <span><strong>{name}在这儿</strong><small>{voice}</small></span>
        <span className="eb-chevron" aria-hidden />
      </button>
    </Group>
    <button className="eb-primary" onClick={choose}>想听什么</button>
    <div className="eb-source-grid">
      {sources.map(source => <button key={source.title} onClick={source.open}>
        {source.icon}<strong>{source.title}</strong><small>{source.caption}</small>
      </button>)}
    </div>
    <Group title="继续上次">
      {latest ? <button className="eb-row eb-continue" onClick={() => resume(latest)}>
        <span className="eb-cover" aria-hidden />
        <span><strong>{latest.title}</strong><small>{storyLabels[latest.source]} · 第 {Math.min(latest.progress.index + 1, total)} 段 / 共 {total} 段</small>
          <progress value={Math.min(latest.progress.index + 1, total)} max={Math.max(1, total)} /></span>
        <span className="eb-round-play"><Icon name="play" size={17} /></span>
      </button> : <p className="eb-empty eb-inset">读到一半的故事会留在这里。</p>}
    </Group>
    {recent.length > 0 && <Group title="最近">{recent.map(story => <StoryRow key={story.id} story={story} open={open} />)}</Group>}
  </>;
}
