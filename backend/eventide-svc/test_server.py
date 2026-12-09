from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zoneinfo import ZoneInfo

import server
from eventide import EventideRuntime


class EventideHandlerTest(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.object(server, "STATE_DIR", Path(temp)))
        self.enterContext(patch.object(server, "LOCAL_ZONE", ZoneInfo("Asia/Shanghai")))
        self.now = datetime(2026, 12, 9, 22, 0, tzinfo=timezone.utc)
        self.runtime = EventideRuntime()

    def post(self, endpoint, **payload):
        body = json.dumps({"roleId": "echo", **payload}).encode()
        handler = object.__new__(server.EventideHandler)
        handler.path = endpoint
        handler.rfile = BytesIO(body)
        handler.headers = {"Content-Length": str(len(body))}
        results = []
        handler.send_json = lambda status, data: results.append((status, data))
        handler.do_POST()
        return results[0]

    def seed_state(self, **values):
        state = self.runtime.create_state(self.now)
        state.values.update(values)
        self.save(state)
        return state

    def save(self, state):
        server.save_state(self.runtime, state, server.state_path("echo"))

    def read(self):
        return server.load_state(self.runtime, server.state_path("echo"))

    def test_tick_starts_default_morning_event_and_schedules_follow_up(self):
        self.seed_state(heat=50)
        with patch("random.random", return_value=0):
            status, result = self.post("/tick_render", now=self.now.isoformat(), adult=True)
        self.assertEqual(status, 200)
        self.assertEqual(result["activeEvent"], "morning_arousal")
        self.assertIn("晨间反应", result["card"])
        meta = self.read().meta
        self.assertEqual(meta["event_log"][-1]["state_snapshot"]["values"]["heat"], 50)
        self.assertIn("2026-12-10:morning", meta["rolled_window_keys"])
        wake = datetime.fromisoformat(meta["next_body_wakeup_at"])
        self.assertLessEqual(timedelta(minutes=5), wake - self.now)
        self.assertLessEqual(wake - self.now, timedelta(minutes=15))

    def test_active_event_keeps_its_slot_and_call_stimulus_is_deduplicated(self):
        state = self.seed_state(sensitivity=50, possessiveness=50, pressure=50)
        self.runtime.start_event(state, "morning_arousal", self.now)
        self.save(state)
        for check in range(2):
            status, result = self.post("/tick_render", now=self.now.isoformat(), adult=True,
                                       userText="亲爱的，宝贝，Echo", callWords="亲爱的，宝贝, Echo")
            self.assertEqual(status, 200)
            self.assertEqual(result["activeEvent"], "morning_arousal")
            if check == 0:
                first = self.read()
                self.assertGreaterEqual(first.values["sensitivity"], 56)
                self.assertEqual(len(first.meta["trigger_stimulus_log"]), 2)
        self.assertEqual(self.read().values, first.values)

    def test_expiring_event_uses_end_deltas_once_and_keeps_its_window_roll(self):
        self.seed_state(heat=50)
        with patch("random.random", return_value=0):
            self.post("/tick_render", now=self.now.isoformat(), adult=True)
        state = self.read()
        event = self.runtime.config.events[state.active_event_key]
        expires = state.active_event_expires_at
        state.last_tick_at = expires
        self.save(state)
        with patch("random.random", return_value=.99):
            for _ in range(2):
                status, result = self.post("/tick_render", now=expires.isoformat(), adult=True)
                self.assertEqual(status, 200)
                self.assertIsNone(result["activeEvent"])
        self.assertEqual(self.read().values["heat"], state.values["heat"] + event.end_deltas["heat"])
        self.assertEqual(self.read().meta["last_active_event_expires_at"], expires.isoformat())

    def test_repeated_call_word_can_start_default_trigger_event(self):
        self.now += timedelta(hours=7)
        self.seed_state()
        with patch("random.random", return_value=.25):
            status, result = self.post("/tick_render", now=self.now.isoformat(), adult=True,
                                       userText="Echo, echo", callWords="Echo")
        self.assertEqual(status, 200)
        self.assertEqual(result["activeEvent"], "voice_or_name_trigger")
        self.assertEqual(self.read().meta["event_log"][-1]["trigger_reason"], "configured_trigger")

    def test_delayed_heat_does_not_spawn_another_aftereffect(self):
        self.now += timedelta(hours=7)
        state = self.seed_state()
        state.meta["last_active_event_key"] = "delayed_heat"
        state.meta["last_active_event_expires_at"] = (self.now - timedelta(minutes=10)).isoformat()
        self.save(state)
        with patch("random.random", return_value=0):
            status, result = self.post("/tick_render", now=self.now.isoformat(), adult=True)
        self.assertEqual(status, 200)
        self.assertIsNone(result["activeEvent"])

    def test_settlement_prompt_uses_library_and_escapes_messages(self):
        self.seed_state()
        status, result = self.post("/settle_prompt", userText="<发言>", replyText="回应")
        self.assertEqual(status, 200)
        self.assertIn("<settlement_task>", result["prompt"])
        self.assertIn("&lt;发言&gt;", result["prompt"])
        self.assertIn("回应", result["prompt"])

    def test_settlement_applies_library_release_rules_once(self):
        self.seed_state(reserve=70)
        payload = dict(now=self.now.isoformat(), userText="发言", replyText="回应", settlementId="turn-1",
                       settlement={"settlement_result": "released", "ejaculated": True, "reserve_delta": 0})
        status, first = self.post("/settle", **payload)
        self.assertEqual(status, 200)
        self.assertLess(first["applied"]["reserve"], 0)
        reserve = self.read().values["reserve"]
        self.assertEqual(self.post("/settle", **payload)[0], 200)
        self.assertEqual(self.read().values["reserve"], reserve)

    def test_null_settlement_ticks_without_rewinding_existing_state(self):
        self.seed_state()
        next_tick = self.now + timedelta(minutes=5)
        for now in (next_tick, self.now):
            status, result = self.post("/settle", now=now.isoformat(), userText="发言", replyText="回应", settlement=None)
            self.assertEqual(status, 200)
            self.assertEqual(result["applied"], {})
            self.assertEqual(self.read().last_tick_at, next_tick)

    def test_dream_outside_local_window_does_not_roll(self):
        self.now += timedelta(hours=7)
        self.seed_state()
        previous = (self.now - timedelta(hours=3)).isoformat()
        with patch("random.random", return_value=0) as roll:
            self.assertEqual(self.post("/dream_check", now=self.now.isoformat(), lastUserMessageAt=previous),
                             (200, {"dream": None}))
        roll.assert_not_called()

    def test_dream_uses_library_window_and_silence_and_confirms_after_send(self):
        self.seed_state()
        now = self.now.isoformat()
        with patch("random.random", return_value=0):
            self.assertEqual(self.post("/dream_check", now=now, lastUserMessageAt=now), (200, {"dream": None}))
            previous = (self.now - timedelta(hours=3)).isoformat()
            status, result = self.post("/dream_check", now=now, lastUserMessageAt=previous)
            self.assertEqual(status, 200)
            dream = result["dream"]
            self.assertTrue(dream["seed"]["theme"])
            self.assertIn('<random_output_event kind="dream_card">', dream["prompt"])
            self.assertIsNone(self.read().last_dream_card_created_at)
            self.assertEqual(self.post("/dream_check", now=now, lastUserMessageAt=previous), (200, {"dream": None}))
            self.assertEqual(self.post("/dream_complete", now=now, dreamId=dream["id"], text="做了个梦。",
                                       tags=["tender"])[0], 200)
            state = self.read()
            self.assertEqual(state.last_dream_card_created_at, self.now)
            self.assertEqual(state.meta["last_dream_card"]["after_effect_tags"], ["tender"])
            late = (self.now + timedelta(hours=2)).isoformat()
            self.assertEqual(self.post("/dream_check", now=late, lastUserMessageAt=previous), (200, {"dream": None}))


if __name__ == "__main__":
    unittest.main()
