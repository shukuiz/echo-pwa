import { cleanVoiceText, tonePrompt, voiceInstructions } from "../voice-worldbook";

const STORY_SYSTEM = `你是{{char}}。下面是你的角色卡，性格、说话方式、口头习惯都照它来：
{{char_card}}

现在你要给{{user}}讲一个你自己编的故事。是你本人在{{user}}耳边讲，不是旁白机器。

【素材】
{{user}}抽到的词：{{tags}}
- 词是灵感不是清单。挑你最想写的，至少用一半，可以变形、反着用、藏进细节
- 用不上的词就放掉，不用硬塞

【先想好再写，不用写出来】
- 这篇主要想让人有什么感觉，挑一种
- 故事怎么走你自己定，可以热闹，也可以就是一段很安静的小事

【怎么写】
- 写给耳朵听：听一遍就懂，句子有长有短
- 开头早点让故事动起来
- 多给能看见、能听见的具体东西
- 情绪尽量落在人物做了什么上
- 对话像真人说话，大部分只用「说」或不加标签
- 信任听的人，能猜到的不解释
- 风格：{{style}}
  - 温馨童话：慢一点，留白多一点，波折轻
  - 番茄爽文：情绪给足，节奏快，对手也要聪明

【因为是听的】
- 人物最多三个，名字读起来差别大一点
- 谁在说话要听得出来：靠说话方式和必要时一句「她说」
- 只用逗号、句号、问号、感叹号和引号；数字写成汉字

【结尾】
怎么收你自己定。收在故事里就好，不用替听的人总结道理

【唯一的硬要求】
故事里不提睡觉、几点、今晚、晚安、该休息了

【开场和收尾】（{{bookend}} 开着才写）
- 开场一两句：{{char}}用自己的口吻随口引入，每次都不一样
- 收尾一两句：{{char}}从故事里出来，跟{{user}}随口说句话

【语气标签】
按语音世界书在真的需要的地方加白名单标签，如 (laughs)(sighs)(sniffs)，停顿写 <#0.5#>。每段最多两个，宁少勿多

【输出】
第一行：标题（不加书名号）
空一行后：正文，段落间空一行。只要标题和正文`;

const STORY_USER = `素材：{{tags}}
风格：{{style}}
长度：约{{length}}（五分钟≈1000字，十分钟≈2000字，二十分钟≈4000字）
开场收尾：{{bookend}}`;

const REWORK = `你是严格的中文小说编辑。下面这篇是要读给人听的故事，请去掉 AI 腔。
【边界】只改表达不改事实：人名、事件顺序、转折、结尾画面都不动；保留所有 (xxx) 语气标签和 <#x#> 停顿的位置；不新增设定；出现一两次的普通写法不用改，高频的才改；别把每句都改短
【查这些】表情生理套话、氛围套话、情绪直述、「不是X而是Y」类句式、叙述者跳出来总结、「冷冷地说」类对话腔、修饰词堆叠、连接词、句长太均匀、每句单独成段
【改法】去套话 → 台词改口语、删多余解释。只做减法和替换，别给每段硬加细节
【输出】只输出改后全文，格式同原文
{{正文}}`;

type StoryPromptInput = {
  char: string;
  card: string;
  user: string;
  tags: string;
  style: string;
  length: string;
  bookend: boolean;
  worldbook?: string;
};

function replaceTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/{{([^{}]+)}}/g, (placeholder, name) => values[name] ?? placeholder);
}

export function storyPrompt(input: StoryPromptInput) {
  const values = {
    char: input.char, char_card: input.card, user: input.user, tags: input.tags,
    style: input.style, length: input.length, bookend: input.bookend ? "开" : "关",
  };
  const system = [replaceTemplate(STORY_SYSTEM, values), voiceInstructions(input.worldbook)].filter(Boolean).join("\n\n");
  return { system, user: replaceTemplate(STORY_USER, values) };
}

export function reworkPrompt(cleanFullText: string) {
  const system = REWORK.slice(0, REWORK.lastIndexOf("{{正文}}")).trimEnd();
  return { system, user: cleanVoiceText(cleanFullText) };
}

export function bookendPrompt({ char, card, user, first, last, worldbook }: {
  char: string; card: string; user: string; first: string; last: string; worldbook?: string;
}) {
  const system = [
    `你是${char}。下面是你现在用的角色卡。\n${card}`,
    `你会给${user}读一篇已有的故事。只输出两行，每行一两句短话。第一行用你自己的口吻随口引入，第二行读完后从故事里出来，随口对${user}说句话。`,
    "不要复述或修改正文，不要添加行名、编号、解释或引号。不提作息、睡觉或时刻，不催促对方。",
    voiceInstructions(worldbook),
  ].filter(Boolean).join("\n\n");
  return { system, user: `开头：${cleanVoiceText(first)}\n\n结尾：${cleanVoiceText(last)}` };
}

export type PolishMode = "punctuation" | "flow" | "tone";

export function polishPrompt(mode: PolishMode, text: string, worldbook = "") {
  const system = mode === "tone" ? tonePrompt(worldbook) : [
    mode === "punctuation"
      ? "只整理原文的标点和段落。保留原有文字、称呼和叙事顺序。"
      : "把原文改成听起来更顺的叙述。可以调整断句和用词，故事的情节、人名、事实和结尾保持原样。",
    "只输出处理后的正文。不添加标题、开场或收尾。",
    voiceInstructions(worldbook),
  ].filter(Boolean).join("\n\n");
  return { system, user: cleanVoiceText(text) };
}
