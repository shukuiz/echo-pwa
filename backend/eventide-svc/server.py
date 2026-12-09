from dataclasses import asdict
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

from eventide import DreamSeed, EngineSettings, EventideRuntime

from host_events import advance, check_events, minutes_since, saved_time


STATE_DIR = Path(os.environ.get("ECHO_DATA_DIR", Path(__file__).resolve().parents[1] / "data")) / "eventide"
LOCAL_ZONE = ZoneInfo(os.environ.get("ECHO_TZ") or "Asia/Shanghai")
DREAM_SEED = DreamSeed(
    seed_id="echo-dream", theme="梦见一处似曾相识的地方，和她有一个醒来后还记得的片刻。"
)
DREAM_TAGS = {"released", "unfinished", "aroused", "possessive", "tender"}


def state_path(role_id):
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", role_id) if isinstance(role_id, str) else ""
    if not safe_id or len(safe_id) > 120:
        raise ValueError("invalid roleId")
    return STATE_DIR / f"{safe_id}.json"


def parse_time(value):
    if not isinstance(value, str):
        raise ValueError("expected an ISO datetime")
    date = datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
    if date.tzinfo is None:
        date = date.replace(tzinfo=timezone.utc)
    return date.astimezone(timezone.utc)


def load_state(runtime, path):
    try:
        with path.open(encoding="utf-8") as file:
            return runtime.load_state(json.load(file))
    except FileNotFoundError:
        return None


def save_state(runtime, state, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
            temporary_path = Path(file.name)
            json.dump(runtime.dump_state(state), file, ensure_ascii=False)
        temporary_path.replace(path)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def state_summary(runtime, state, now):
    if not state:
        return {"payload": None, "cycle": None, "cycleName": None, "activeEvent": None, "activeEventName": None}
    cycle = runtime.config.cycles.get(state.cycle_key)
    active = (runtime.config.events.get(state.active_event_key)
              if state.active_event_expires_at and now < state.active_event_expires_at else None)
    return {"payload": runtime.payload(state), "cycle": state.cycle_key, "cycleName": cycle.label if cycle else None,
            "activeEvent": active.key if active else None, "activeEventName": active.label if active else None}


def dream_check(runtime, state, now, last_user_at):
    pending = state.meta.get("pending_dream_at")
    if pending and minutes_since(now, saved_time(pending)) < 60:
        return None
    trigger = runtime.maybe_dream(DREAM_SEED, state, now.astimezone(LOCAL_ZONE),
                                  last_counterpart_message_at=last_user_at)
    if not trigger:
        return None
    dream_id = now.isoformat()
    state.meta["pending_dream_at"] = dream_id
    return {"id": dream_id, "seed": asdict(trigger.seed), "prompt": trigger.trigger_content}


def finish_dream(runtime, state, now, data):
    if data["dreamId"] != state.meta.get("pending_dream_at"):
        return
    tags = list(dict.fromkeys(tag for tag in data.get("tags", []) if tag in DREAM_TAGS))[:3]
    runtime.apply_dream_tags(state, tags)
    state.last_dream_card_created_at = now
    state.meta["last_dream_card"] = {
        "id": data["dreamId"], "content": data["text"], "summary": data.get("summary", ""),
        "after_effect_tags": tags,
    }
    state.meta.pop("pending_dream_at", None)


class EventideHandler(BaseHTTPRequestHandler):
    timeout = 4

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        location = urlsplit(self.path)
        if location.path == "/health":
            return self.send_json(200, {"ok": True})
        if location.path != "/state":
            return self.send_json(404, {"error": "not_found"})
        try:
            path = state_path(parse_qs(location.query).get("roleId", [None])[0])
        except ValueError:
            return self.send_json(400, {"error": "invalid_roleId"})
        try:
            runtime = EventideRuntime()
            state = load_state(runtime, path)
            data = state_summary(runtime, state, datetime.now(timezone.utc))
        except (OSError, ValueError, KeyError, TypeError):
            return self.send_json(500, {"error": "state_unavailable"})
        self.send_json(200, data)

    def do_POST(self):
        endpoint = urlsplit(self.path).path
        if endpoint not in {"/tick_render", "/settle_prompt", "/settle", "/dream_check", "/dream_complete"}:
            return self.send_json(404, {"error": "not_found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 64 * 1024:
                raise ValueError("invalid body length")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict) or not isinstance(data.get("adult", True), bool):
                raise ValueError("invalid request")
            path = state_path(data.get("roleId"))
            now = datetime.now(timezone.utc) if endpoint == "/settle_prompt" else parse_time(data.get("now"))
            previous = data.get("lastUserMessageAt")
            last_user_at = parse_time(previous) if previous is not None else None
            if endpoint in {"/settle", "/settle_prompt"}:
                if any(not isinstance(data.get(key), str) for key in ("userText", "replyText")):
                    raise ValueError("invalid interaction texts")
            if endpoint == "/settle":
                settlement = data.get("settlement")
                if settlement is not None and not isinstance(settlement, dict):
                    raise ValueError("invalid settlement")
                if not isinstance(data.get("settlementId", ""), str):
                    raise ValueError("invalid settlement id")
            if endpoint == "/tick_render":
                if not isinstance(data.get("adult"), bool) or any(
                    not isinstance(data.get(key, ""), str) for key in ("userText", "callWords", "inputType", "transcript")
                ):
                    raise ValueError("invalid tick")
            if endpoint == "/dream_complete":
                tags = data.get("tags", [])
                if (any(not isinstance(data.get(key), str) for key in ("dreamId", "text"))
                        or not isinstance(data.get("summary", ""), str)
                        or not isinstance(tags, list) or any(not isinstance(tag, str) for tag in tags)):
                    raise ValueError("invalid dream")
        except (ValueError, OverflowError):
            return self.send_json(400, {"error": "invalid_request"})
        try:
            runtime = EventideRuntime(settings=EngineSettings(adult_private_mode_enabled=data.get("adult", True)))
            state = load_state(runtime, path) or runtime.create_state(now)
            if endpoint == "/settle_prompt":
                window = f'对方：{data["userText"]}\n你：{data["replyText"]}'
                return self.send_json(200, {"prompt": runtime.settlement_prompt(state, window)})
            if endpoint == "/tick_render":
                check_events(runtime, state, now, now.astimezone(LOCAL_ZONE), path.stem, last_user_at, data)
                if data.get("userText") or data.get("transcript"):
                    state.meta["last_user_message_at"] = now.isoformat()
                result = {**state_summary(runtime, state, now), "card": runtime.render_card(state, now)}
            elif endpoint == "/settle":
                history = state.meta.setdefault("settled_turns", [])
                turn_id = data.get("settlementId")
                if turn_id and turn_id in history:
                    return self.send_json(200, {"applied": {}})
                advance(runtime, state, now, saved_time(state.meta.get("last_user_message_at")))
                result = {"applied": runtime.settle(state, settlement) if settlement is not None else {}}
                if turn_id:
                    history.append(turn_id)
                    del history[:-64]
            elif endpoint == "/dream_check":
                check_events(runtime, state, now, now.astimezone(LOCAL_ZONE), path.stem, last_user_at, {})
                result = {"dream": dream_check(runtime, state, now, last_user_at)}
            else:
                advance(runtime, state, now, saved_time(state.meta.get("last_user_message_at")))
                finish_dream(runtime, state, now, data)
                result = {"ok": True}
            save_state(runtime, state, path)
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            return self.send_json(500, {"error": "state_unavailable"})
        self.send_json(200, result)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 18230), EventideHandler) as server:
        server.serve_forever()
