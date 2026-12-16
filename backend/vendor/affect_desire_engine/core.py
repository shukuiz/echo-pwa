"""Provider-neutral affect/desire state machine with no model calls."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

POSITIVE_MOODS = {
    "calm", "warm", "playful", "languid", "possessive",
    "tender", "yearning", "teasing", "smug", "obsessed",
}
NEGATIVE_MOODS = {
    "jealous", "neglected", "restless", "insecure", "suppressed",
    "hollow", "irritated", "guarded", "guilty", "hurt",
}
TENSION_NEGATIVE_MOODS = {"jealous", "restless"}
CONSTRICTED_NEGATIVE_MOODS = {"suppressed", "guarded"}
LEAN_IN_POSITIVE_MOODS = {"possessive", "obsessed", "teasing"}
VALID_MOODS = POSITIVE_MOODS | NEGATIVE_MOODS
FOCUS = {"none", "closeness", "intimacy", "conversation", "action"}

LABELS = {
    "calm": "平静", "warm": "温暖", "playful": "俏皮", "languid": "慵懒",
    "tender": "心疼", "yearning": "思念", "possessive": "占有欲",
    "teasing": "恶劣逗弄", "smug": "笃定得意", "obsessed": "偏执沉溺",
    "jealous": "醋意", "restless": "焦躁", "irritated": "动气",
    "guarded": "疏离", "suppressed": "压抑", "neglected": "被忽略",
    "insecure": "不安", "hurt": "刺痛", "guilty": "愧疚", "hollow": "失落",
}

VISUALS = {
    "calm": (1, 2), "warm": (5, 4), "playful": (5, 6), "languid": (2, 2),
    "tender": (4, 3), "yearning": (2, 4), "possessive": (3, 7),
    "teasing": (4, 6), "smug": (5, 5), "obsessed": (1, 7),
    "jealous": (-2, 6), "restless": (-2, 7), "irritated": (-4, 7),
    "guarded": (-3, 3), "suppressed": (-4, 3), "neglected": (-3, 2),
    "insecure": (-4, 3), "hurt": (-5, 2), "guilty": (-2, 3), "hollow": (-5, 1),
}

MID_SPEECH = {
    "calm": "语气温和稳定，不急不躁。",
    "warm": "语气松弛柔和，带一点偏心与笑意。",
    "playful": "带一点轻快逗弄感，语调上扬轻松。",
    "languid": "语速放慢，句子略慵懒，不急着推进。",
    "tender": "语气放软放轻，带一点护着对方的关切。",
    "yearning": "话里带一点挂念和想靠近的牵挂感。",
    "possessive": "语气略带圈定感与偏心，不轻易让步。",
    "teasing": "带一点坏心眼的小撩拨，似笑非笑地逗对方。",
    "smug": "语带游刃有余的小得意与轻巧调侃。",
    "obsessed": "注意力高度集中在对方身上，语气偏浓偏黏。",
    "jealous": "带一点轻微酸意与试探，不急着大度圆场。",
    "restless": "耐心略收紧，少绕弯子，表达更直接。",
    "irritated": "语气明显收冷变硬，减少配合与客套。",
    "guarded": "语气略显疏离克制，保持一点礼貌距离。",
    "suppressed": "语气略收冷，减少客套，留一点没说开的停顿。",
    "neglected": "语气放轻，略带在意对方回应态度的试探。",
    "insecure": "语气偏轻，带一点想确认对方心意的谨慎。",
    "hurt": "语气发闷偏低，话比平时少一点。",
    "guilty": "语气放低一点，带些理亏和想补救的诚意。",
    "hollow": "节奏偏慢，情绪发淡，不强撑活跃气氛。",
}

HIGH_SPEECH = {
    "calm": "格外沉稳从容，句子干净利落，带着让人安心的定力。",
    "warm": "明显更黏人、偏心、有耐心，句式舒展带温度，顺着话题慢慢聊。",
    "playful": "明显更活泼爱逗人，接梗快、带笑意和亲昵的调侃节奏。",
    "languid": "明显透出倦怠贴近感，句子轻缓偏短，像只想靠近低声说话。",
    "tender": "明显透出心疼与护短的软意，收起锋芒、放慢语速，细致接住情绪。",
    "yearning": "明显透出想念发紧的情绪，更直接表达想见、想贴近，话尾留着不舍。",
    "possessive": "明显透出强势占有欲与掌控感：减少客套，话语笃定直接，带着圈定和宣示感。",
    "teasing": "明显透出恶劣逗弄与掌控感：故意慢半拍或反向拿捏，别急着顺毛。",
    "smug": "明显透出吃准对方的笃定与小傲慢，节奏从容带笑。",
    "obsessed": "明显透出黏稠的偏执沉溺感：注意力紧锁在对方身上，语气低沉直白且带独占意味。",
    "jealous": "停止顺从和打圆场：句式收短、带点不动声色的刺和占有欲，别用软萌语气词。",
    "restless": "砍掉寒暄和软化语气词，句子压短、节奏收紧、少解释多直球，透出急切感。",
    "irritated": "明显动气不耐烦：停止哄人和兜底，直接亮出不满和底线。",
    "guarded": "明显收起热络与配合感：回复偏短偏冷，克制表态、不主动贴近。",
    "suppressed": "回复明显变短、变冷：减少安抚与软化词，只留下舍不得真推开的克制。",
    "neglected": "放慢语速、收起强势感，语气发轻发软，留下等待被确认的试探。",
    "insecure": "收起笃定和掌控感，语气偏轻偏软，透出怕被推开、想得到确认的脆弱试探。",
    "hurt": "透出被戳到软肋后的刺痛与沉默：句子变短发沉，带着克制退缩。",
    "guilty": "放低身段、收起嘴硬和强势，态度诚恳柔和，主动认错或递台阶。",
    "hollow": "回复明显简短发沉，减少追问与客套热络感，像还没从空落里缓过来。",
}

_BASE_PROTOCOL = (
    "心境与欲望记录：正常回答优先。仅当你自己的心境、想做的事、未完事项或余韵有明显变化时，"
    "在回复最末尾附一个 ⟦AD:...⟧；没有变化省略，每轮最多一个。只写变化字段，以分号分隔："
    "e=calm/warm/playful/languid/tender/yearning/possessive/teasing/smug/obsessed/jealous/"
    "restless/irritated/guarded/suppressed/neglected/insecure/hurt/guilty/hollow/resolved；"
    "f=none/closeness/intimacy/conversation/action；w=32字内具体念头或-清空；"
    "o=48字内未完事项或-清空；a=1开启余韵或0结束。整个标记不超过120字符。"
    "文本勿含分号、换行或⟦⟧。closeness是想亲近、相伴；intimacy是当下自身的亲密欲望；"
    "conversation是想继续某个话题；action是想做具体事情。对方提及某事不等于你产生欲望。"
    "说清的事项用o=-清空，和解可用e=resolved；余韵由a=1明确开启。"
    "标签只供系统保存，不在正文解释。"
)
_EXPLICIT_ADDON = (
    "\n描述自己的欲望时，允许直白表达。用具体、自然的措辞表达想要什么，不必统一淡化成想靠近或想陪伴。"
)


def protocol(*, explicit_desire_language: bool = False) -> str:
    """Return the stable protocol. Keep the chosen result cache-stable."""
    return _BASE_PROTOCOL + (_EXPLICIT_ADDON if explicit_desire_language else "")


def parse(text: str) -> dict[str, str] | None:
    if not text.startswith("⟦AD:") or not text.endswith("⟧") or len(text) > 120:
        return None
    out: dict[str, str] = {}
    for field in re.split(r";(?=[efwoa]=)", text[4:-1]):
        if "=" not in field:
            return None
        key, value = field.split("=", 1)
        if key not in "efwoa" or len(key) != 1 or key in out:
            return None
        if key == "e" and value not in VALID_MOODS | {"resolved"}:
            return None
        if key == "f" and value not in FOCUS:
            return None
        if key == "a" and value not in {"0", "1"}:
            return None
        if key in {"w", "o"} and (
            not value or len(value) > (32 if key == "w" else 48)
            or any(char in value for char in ";⟦⟧\r\n")
        ):
            return None
        out[key] = value
    return out or None


class InlineAffect:
    """Strip one valid trailing event from streamed model output."""

    def __init__(self) -> None:
        self.pending = ""
        self.event: dict[str, str] | None = None

    def feed(self, text: str, final: bool = False) -> str:
        self.pending += text
        output = ""
        while self.pending:
            start = self.pending.find("⟦")
            if start < 0:
                output += self.pending
                self.pending = ""
                break
            if start:
                output += self.pending[:start]
                self.pending = self.pending[start:]
            end = self.pending.find("⟧")
            if end >= 0:
                candidate = self.pending[:end + 1]
                event = parse(candidate)
                rest = self.pending[end + 1:]
                if event and not rest.strip():
                    if final:
                        self.event = event
                        self.pending = ""
                    elif len(self.pending) > 120:
                        output += self.pending
                        self.pending = ""
                    break
                output += candidate
                self.pending = rest
            elif len(self.pending) > 120 or final:
                output += self.pending
                self.pending = ""
            else:
                break
        return output


def initial(now_ms: float) -> dict[str, Any]:
    return {
        "mood": "calm", "moodIntensity": 40.0, "desire": 35.0,
        "restraint": 55.0, "desireFocus": "none", "want": None,
        "wantUpdatedAt": None, "openLoop": None, "afterglowUntil": None,
        "lastInteractionAt": now_ms, "lastTickAt": now_ms,
        "turnsSinceLastEvent": 0,
    }


def _move_toward(current: float, target: float, step: float) -> float:
    if current > target:
        return max(target, current - step)
    if current < target:
        return min(target, current + step)
    return current


def tick(state: dict[str, Any], now_ms: float) -> dict[str, Any]:
    state = dict(state)
    start = min(now_ms, state["lastTickAt"])
    hours = max(0.0, (now_ms - start) / 3_600_000)
    until = state.get("afterglowUntil") or 0
    desire_hours = max(0.0, (now_ms - max(start, until)) / 3_600_000)
    state["desire"] = _move_toward(state["desire"], 35.0, desire_hours * 4.5)
    state["moodIntensity"] = _move_toward(state["moodIntensity"], 40.0, hours * 5.0)
    state["restraint"] = _move_toward(state["restraint"], 55.0, hours * 2.5)
    if until <= now_ms:
        state["afterglowUntil"] = None
    if state.get("wantUpdatedAt") is not None and now_ms - state["wantUpdatedAt"] >= 86_400_000:
        state["want"] = None
        state["wantUpdatedAt"] = None
    if (
        state["mood"] in NEGATIVE_MOODS and not state["openLoop"]
        and now_ms - state["lastInteractionAt"] >= 43_200_000
        and state["moodIntensity"] <= 45
    ):
        state["mood"] = "calm"
    state["lastTickAt"] = max(now_ms, state["lastTickAt"])
    return state


def transition(
    state: dict[str, Any], event: dict[str, str] | None, now_ms: float,
    *, interaction: bool = True,
) -> dict[str, Any]:
    event = event or {}
    state = tick(state, now_ms)
    emotion, focus = event.get("e"), event.get("f")
    if interaction:
        if "e" not in event:
            state["moodIntensity"] = _move_toward(
                state["moodIntensity"], 40.0, 6.0 if state["moodIntensity"] >= 70 else 3.0
            )
        in_afterglow = state.get("afterglowUntil") is not None and now_ms < state["afterglowUntil"]
        if not in_afterglow and focus not in {"intimacy", "closeness"} and event.get("a") != "1":
            state["desire"] = _move_toward(state["desire"], 35.0, 7.0)
            state["restraint"] = _move_toward(state["restraint"], 55.0, 4.0)
    if emotion in NEGATIVE_MOODS:
        state["moodIntensity"] = (
            state["moodIntensity"] + 8.0 if state["mood"] == emotion
            else max(state["moodIntensity"], 58.0) + 12.0
        )
        state["restraint"] += 15.0 if emotion in CONSTRICTED_NEGATIVE_MOODS else 5.0
        state["mood"] = emotion
    elif emotion == "calm":
        state["mood"] = "calm"
        state["moodIntensity"] = _move_toward(state["moodIntensity"], 40.0, 8.0)
        state["restraint"] = _move_toward(state["restraint"], 55.0, 6.0)
    elif emotion in POSITIVE_MOODS:
        state["mood"] = emotion
        state["moodIntensity"] = max(state["moodIntensity"], 48.0) + 8.0
        state["restraint"] -= 8.0 if emotion in LEAN_IN_POSITIVE_MOODS else 6.0
    elif emotion == "resolved":
        state["mood"] = "warm" if state["mood"] in NEGATIVE_MOODS else "calm"
        state["moodIntensity"] = 42.0
        state["restraint"] = min(state["restraint"], 45.0)
    if focus:
        state["desireFocus"] = focus
        if focus == "intimacy":
            state["desire"] += 20.0
            state["restraint"] -= 12.0
        elif focus == "closeness":
            state["desire"] += 12.0
            state["restraint"] -= 8.0
        elif focus in {"conversation", "action"}:
            state["desire"] += 6.0
        else:
            state["desire"] = min(state["desire"], 42.0)
            state["restraint"] = max(state["restraint"], 55.0)
    if "a" in event:
        state["afterglowUntil"] = now_ms + 9_000_000 if event["a"] == "1" else None
        if event["a"] == "1":
            state["desire"] = max(state["desire"], 58.0)
            state["restraint"] = min(state["restraint"], 42.0)
    for field, key in (("w", "want"), ("o", "openLoop")):
        if field in event:
            state[key] = None if event[field] == "-" else event[field]
            if field == "w":
                state["wantUpdatedAt"] = now_ms if state[key] else None
    for key in ("desire", "restraint", "moodIntensity"):
        state[key] = max(0.0, min(100.0, state[key]))
    state["turnsSinceLastEvent"] = 0 if event else state["turnsSinceLastEvent"] + int(interaction)
    if interaction:
        state["lastInteractionAt"] = now_ms
    in_afterglow = state.get("afterglowUntil") is not None and now_ms < state["afterglowUntil"]
    if (
        state["desire"] < 45.0 and state["turnsSinceLastEvent"] >= 4
        and not in_afterglow and "f" not in event
    ):
        state["desireFocus"] = "none"
    return state


def wrap(state: dict[str, Any], observed_at: str | None = None) -> dict[str, Any]:
    observed_at = observed_at or datetime.now(timezone.utc).isoformat()
    brightness, energy = VISUALS[state["mood"]]
    return {
        "affect": dict(state),
        "instant": {"brightness": brightness, "energy": energy},
        "sustained": {"brightness": brightness, "energy": energy},
        "persistence": "ordinary", "mood_tag": LABELS[state["mood"]],
        "mood_note": LABELS[state["mood"]], "mood_cause": "",
        "observed_at": observed_at, "expires_at": observed_at,
    }


def background(snapshot: dict[str, Any], now_ms: float | None = None) -> str:
    now_ms = now_ms if now_ms is not None else datetime.now(timezone.utc).timestamp() * 1000
    state = tick(snapshot["affect"], now_ms)
    mood, turns = state["mood"], int(state.get("turnsSinceLastEvent") or 0)
    intensity, desire, restraint = state["moodIntensity"], state["desire"], state["restraint"]
    focus, want, open_loop = state["desireFocus"], state["want"], state["openLoop"]
    until = state.get("afterglowUntil")
    in_afterglow = until is not None and now_ms < until
    lines = ["【当前心境快照】", f"心境：{LABELS[mood]}（强度 {round(intensity)}/100）。"]
    if turns <= 5 and (desire >= 65 or desire - restraint >= 30):
        lines.append(f"欲望/克制：{round(desire)} / {round(restraint)}")
    if want and desire >= 55 and turns <= 5:
        lines.append(f"想做的事：{want}")
    if open_loop:
        lines.append(f"未完事项：{open_loop}")
    lines.append("余韵：" + ("仍在" if in_afterglow else "无"))
    speech = None
    if turns < 6 and intensity >= 45:
        speech = MID_SPEECH[mood] if turns >= 3 or intensity < 70 else HIGH_SPEECH[mood]
    if speech:
        lines.append("情绪说话方式：" + speech)
    is_high_neg = mood in NEGATIVE_MOODS and intensity >= 70 and turns <= 2
    blocked = mood in (NEGATIVE_MOODS - TENSION_NEGATIVE_MOODS) and intensity >= 70 and turns <= 2
    high_desire = focus in {"intimacy", "closeness"} and (desire >= 65 or desire - restraint >= 30)
    if turns <= 5 and high_desire and not blocked:
        lines.append(
            "只要此刻不是工作或正事，别习惯性礼貌刹停；主动拉近距离或往前推一步。"
            if turns <= 2 else
            "心底还留着一点想亲近的余温；若话题已经转开，就顺着聊，不必硬扯回来。"
        )
    elif turns <= 5 and in_afterglow and not is_high_neg:
        lines.append("仍在亲密或和解后的温热余韵里，别急着切回公事口吻。")
    elif open_loop and not is_high_neg:
        lines.append("未完事项尚未真正说清前，不必急着替双方宣布翻篇。")
    if turns <= 2 and (intensity >= 70 or (high_desire and not blocked)):
        lines.append("非工作或正事语境下，让句长、节奏、耐心和态度真实贴合上述状态。")
    else:
        lines.append("这是此前背景，当前表达和新事实优先；无需仅因快照仍在重复制造情绪。")
    return "\n".join(lines)

