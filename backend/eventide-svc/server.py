from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.parse import parse_qs, urlsplit

from eventide import EngineSettings, EventideRuntime


STATE_DIR = Path(os.environ.get("ECHO_DATA_DIR", Path(__file__).resolve().parents[1] / "data")) / "eventide"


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
            data = {"payload": runtime.payload(state), "cycle": state.cycle_key, "activeEvent": state.active_event_key} if state else {
                "payload": None, "cycle": None, "activeEvent": None,
            }
        except (OSError, ValueError, KeyError, TypeError):
            return self.send_json(500, {"error": "state_unavailable"})
        self.send_json(200, data)

    def do_POST(self):
        if urlsplit(self.path).path != "/tick_render":
            return self.send_json(404, {"error": "not_found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192:
                raise ValueError("invalid body length")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict) or not isinstance(data.get("adult"), bool):
                raise ValueError("expected an object with adult set to a boolean")
            path = state_path(data.get("roleId"))
            now = parse_time(data.get("now"))
            previous = data.get("lastUserMessageAt")
            last_user_at = parse_time(previous) if previous is not None else None
        except (ValueError, OverflowError):
            return self.send_json(400, {"error": "invalid_request"})
        try:
            runtime = EventideRuntime(settings=EngineSettings(adult_private_mode_enabled=data["adult"]))
            state = load_state(runtime, path) or runtime.create_state(now)
            card = runtime.tick_and_render(state, now, last_counterpart_message_at=last_user_at)
            save_state(runtime, state, path)
            result = {"card": card, "payload": runtime.payload(state), "cycle": state.cycle_key}
        except (OSError, ValueError, KeyError, TypeError):
            return self.send_json(500, {"error": "state_unavailable"})
        self.send_json(200, result)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 18230), EventideHandler) as server:
        server.serve_forever()
