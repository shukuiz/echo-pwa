"""Echo's host scheduler for Eventide's documented default trigger table."""

from datetime import datetime, timedelta
import random
import re

from eventide import find_trigger_matches


STRONG_EVENTS = {
    "morning_arousal", "night_heat", "cycle_surge", "control_slip", "demanding",
    "marking_impulse", "pheromone_disorder", "delayed_heat",
}
SCENT_SOURCE_EVENTS = STRONG_EVENTS - {"delayed_heat"}
WAKE_MINUTES = {
    "morning_arousal": (5, 15), "cycle_surge": (5, 15), "control_slip": (5, 15),
    "voice_or_name_trigger": (8, 15), "night_heat": (10, 20), "demanding": (10, 20),
    "marking_impulse": (10, 25), "dream_afterglow": (10, 25),
}


def saved_time(value):
    return datetime.fromisoformat(value) if value else None


def minutes_since(now, earlier):
    return (now - earlier).total_seconds() / 60 if earlier else float("inf")


def snapshot(state):
    return {"cycle_key": state.cycle_key, "active_event_key": state.active_event_key, "values": dict(state.values)}


def advance(runtime, state, now, last_user_at=None):
    # A detached settlement may arrive after a newer chat tick.
    if state.last_tick_at and now < state.last_tick_at:
        return
    expires = state.active_event_expires_at
    runtime.tick(state, now, last_counterpart_message_at=last_user_at)
    if expires and expires <= now and state.active_event_key:
        # The library closes events at the start of a tick segment. At the
        # exact end of the final segment, apply its end deltas at the boundary.
        event = runtime.config.events.get(state.active_event_key)
        if event:
            runtime.apply_delta(state, event.end_deltas)
        state.meta["last_active_event_key"] = state.active_event_key
        state.active_event_key = state.active_event_started_at = state.active_event_expires_at = None
    if expires and not state.active_event_key:
        state.meta["last_active_event_expires_at"] = expires.isoformat()
        state.meta.pop("next_body_wakeup_at", None)


def window_key(local_now, name, start, end):
    minute = local_now.hour * 60 + local_now.minute
    date = local_now.date()
    if start < end:
        if not start <= minute <= end:
            return None
    elif minute <= end:
        date -= timedelta(days=1)
    elif minute < start:
        return None
    return f"{date.isoformat()}:{name}"


def apply_stimulus(runtime, state, now, matches):
    log = {key: at for key, at in state.meta.get("trigger_stimulus_log", {}).items()
           if minutes_since(now, saved_time(at)) < 10}
    for match in matches:
        if len(log) >= 2:
            break
        if match.key not in log:
            runtime.apply_delta(state, {
                "sensitivity": random.randint(3, 8),
                "possessiveness": random.randint(1, 3),
                "pressure": random.randint(0, 4),
            })
            log[match.key] = now.isoformat()
    state.meta["trigger_stimulus_log"] = log


def event_candidates(state, now, local_now, last_user_at, matches, recent_replies, previous):
    values = state.values
    heat, pressure, control = (values.get(key, 0) for key in ("heat", "pressure", "control"))
    sensitivity, reserve, possessiveness, fatigue = (
        values.get(key, 0) for key in ("sensitivity", "reserve", "possessiveness", "fatigue")
    )
    sensitive = state.cycle_key == "sensitive"
    silence = minutes_since(now, last_user_at) if last_user_at else 0
    morning = window_key(local_now, "morning", 330, 630)
    evening = window_key(local_now, "evening", 1080, 120)
    night = window_key(local_now, "night", 1380, 180)
    meta = state.meta
    missed = meta.get("last_missed_state_snapshot", {}).get("values", {})
    missed_minutes = minutes_since(now, saved_time(meta.get("last_missed_event_check_at")))
    delayed = (30 <= missed_minutes <= 180
               and bool(STRONG_EVENTS.intersection(meta.get("last_missed_event_candidates", [])))
               and (heat >= max(55, missed.get("heat", 0) - 5)
                    or pressure >= max(55, missed.get("pressure", 0) - 5)))
    last_end = meta.get("last_active_event_expires_at")
    gap = minutes_since(now, saved_time(last_end))
    scent = last_end and gap <= 180 and meta.get("last_active_event_key") in SCENT_SOURCE_EVENTS
    scent_key = f"strong_end:{last_end}" if scent else f"ebb:{state.cycle_started_at.isoformat()}"
    dream = meta.get("last_dream_card", {})
    dream_age = minutes_since(now, state.last_dream_card_created_at)
    dream_afterglow = (0 <= dream_age <= 480 and bool(dream.get("id"))
                       and bool({"aroused", "unfinished", "possessive", "tender"}.intersection(dream.get("after_effect_tags", []))))
    rapid_change = previous and (heat - previous.get("heat", heat) >= 10 or previous.get("control", control) - control >= 10)
    name_probability = max((.35 if match.voice else .30 if match.count > 1 else .20 for match in matches), default=0)
    marking_without_window = sensitive or silence >= 60
    # Priority order, hard condition, probability, cooldown hours, reason, roll key.
    return [
        ("cycle_surge", sensitive and (heat >= 75 or reserve >= 70), .50, 12, "sensitive_cycle", None),
        ("morning_arousal", morning and (heat >= 45 or state.cycle_key != "stable"),
         .75 if state.cycle_key in {"preheat", "sensitive"} else .45, 20, "morning_window", morning),
        ("night_heat", night and silence >= 30 and (reserve >= 55 or heat >= 60),
         .60 if sensitive else .30, 8, "night_window", night),
        ("control_slip", control <= 35 and (heat >= 70 or pressure >= 70), .60, 4, "low_control", None),
        ("demanding", sensitive or (heat >= 65 and pressure >= 55), .35, 6, "sensitivity_or_pressure", None),
        ("marking_impulse", possessiveness >= 60 and (marking_without_window or night), .40, 8,
         "possessiveness", None if marking_without_window else night),
        ("pheromone_disorder", sensitive and rapid_change, .30, 8, "rapid_body_change", None),
        ("holding_back", heat >= 70 and control >= 35, .70, 4, "heat_and_control", None),
        ("voice_or_name_trigger", bool(matches), name_probability + (.10 if sensitive else 0), 2, "configured_trigger", None),
        ("nesting", evening and (fatigue >= 35 or possessiveness >= 55), .30, 12, "evening_window", evening),
        ("delayed_heat", delayed, .35, 6, "missed_strong_event", None),
        ("low_fever_cling", recent_replies and sensitivity >= 60 and 45 <= heat < 70, .30, 4, "recent_replies", None),
        ("waiting_restless", 60 <= silence <= 120 and (pressure >= 55 or possessiveness >= 60), .30, 5, "waiting", None),
        ("restraint_rebound", last_end and gap >= 480 and reserve >= 70, .25, 8, "no_event_gap", f"no_event_gap:{local_now.date()}"),
        ("closeness_hunger", state.cycle_key in {"sensitive", "ebb", "recovery"} and sensitivity >= 60 and fatigue <= 75,
         .35, 6, "sensitivity", None),
        ("dream_afterglow", dream_afterglow, .35 if dream_age <= 240 else .17, 0, "dream_after_effect", dream.get("id")),
        ("scent_aftereffect", scent or state.cycle_key == "ebb", .60, 4, "recent_strong_event_or_ebb", scent_key),
    ]


def check_events(runtime, state, now, local_now, role_id, last_user_at, data):
    advance(runtime, state, now, last_user_at)
    meta = state.meta
    words = re.split("[,，]", data.get("callWords", ""))
    matches = find_trigger_matches([{"text": word.strip().lower()} for word in words], data.get("userText"),
                                  input_type=data.get("inputType"), transcript=data.get("transcript"))
    if state.active_event_key:
        apply_stimulus(runtime, state, now, matches)
        return

    last_check_gap = minutes_since(now, saved_time(meta.get("last_event_check_at")))
    if last_check_gap < 10:
        return
    meta["last_event_check_at"] = now.isoformat()
    previous = meta.get("last_event_check_values") if last_check_gap <= 30 else None
    meta["last_event_check_values"] = dict(state.values)
    candidates = event_candidates(state, now, local_now, last_user_at, matches, data.get("recentReplies"), previous)
    window_rolls = meta.setdefault("rolled_window_keys", [])
    aftereffect_rolls = meta.setdefault("rolled_aftereffect_keys", [])
    dream_rolls = meta.setdefault("rolled_dream_afterglow_keys", [])
    by_key = meta.setdefault("event_cooldown_expires", {})
    window_keys_used, considered, passed = set(), [], []

    def eligible(key, cooldown):
        return minutes_since(now, saved_time(by_key.get(key))) >= cooldown * 60

    for key, condition, probability, cooldown, reason, roll_key in candidates:
        if not condition or not eligible(key, cooldown):
            continue
        if key == "restraint_rebound" and any(event in STRONG_EVENTS for event, _ in passed):
            continue
        if roll_key:
            if key in {"restraint_rebound", "scent_aftereffect"}:
                if roll_key in aftereffect_rolls:
                    continue
                aftereffect_rolls.append(roll_key)
            elif key == "dream_afterglow":
                if roll_key in dream_rolls:
                    continue
                dream_rolls.append(roll_key)
            else:
                if roll_key in window_rolls:
                    continue
                window_keys_used.add(roll_key)
        considered.append(key)
        if random.random() < probability:
            passed.append((key, reason))

    window_rolls.extend(sorted(window_keys_used))
    for keys in (window_rolls, aftereffect_rolls, dream_rolls):
        del keys[:-32]
    if not passed and STRONG_EVENTS.intersection(considered) and eligible("strange_calm", 4):
        if max(state.values.get("heat", 0), state.values.get("pressure", 0)) >= 65 and random.random() < .25:
            passed.append(("strange_calm", "missed_strong_event"))
    if not passed:
        if considered:
            meta.update(last_missed_event_check_at=now.isoformat(), last_missed_event_candidates=considered,
                        last_missed_state_snapshot=snapshot(state))
        return

    key, reason = passed[0]
    before = snapshot(state)
    if runtime.start_event(state, key, now):
        expires_at = state.active_event_expires_at.isoformat()
        by_key[key] = expires_at
        wake_at = now + timedelta(minutes=random.randint(*WAKE_MINUTES.get(key, (15, 30))))
        meta["next_body_wakeup_at"] = wake_at.isoformat()
        entry_id = f"{role_id}:{key}:{now.isoformat()}"
        log = meta.setdefault("event_log", [])
        if not any(entry["id"] == entry_id for entry in log):
            log.append({"id": entry_id, "event_key": key, "started_at": now.isoformat(), "expires_at": expires_at,
                        "trigger_reason": reason, "state_snapshot": before})
            del log[:-48]
