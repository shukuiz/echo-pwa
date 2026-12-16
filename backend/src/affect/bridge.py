"""Run the vendored engine without a separate service or Python dependencies."""

import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "vendor"))
from affect_desire_engine.core import background, initial, parse, protocol, tick, transition, wrap


def run(request):
    now = request["now"]
    state = request.get("state") or initial(now)
    if request["operation"] == "context":
        return {
            "protocol": protocol(explicit_desire_language=request["explicit"]),
            "background": background(wrap(state), now),
        }
    if request["operation"] == "settle":
        return transition(state, parse(request["tag"] or ""), now, interaction=request["interaction"])
    if request["operation"] == "dream":
        state = tick(state, now)
        return {
            "mood": wrap(state)["mood_tag"] if state["turnsSinceLastEvent"] < 6 and state["moodIntensity"] >= 45 else None,
            "openLoop": state["openLoop"],
        }
    raise ValueError("Unknown affect engine operation")


json.dump(run(json.load(sys.stdin)), sys.stdout, ensure_ascii=False)
