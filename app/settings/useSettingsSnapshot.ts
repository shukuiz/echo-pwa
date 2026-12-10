"use client";

import { useEffect, useState } from "react";
import { api, type EchoSettings } from "@/lib/api";
import { useStore } from "@/lib/store";

export function useSettingsSnapshot() {
  const { ready } = useStore();
  const [config, setConfig] = useState<EchoSettings>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    api.getSettings().then((value) => {
      if (active) setConfig(value);
    }).catch((cause) => {
      if (active) setError((cause as Error).message || "设置暂时读不到");
    });
    return () => { active = false; };
  }, [attempt, ready]);

  function reload() {
    setError("");
    setConfig(undefined);
    setAttempt((value) => value + 1);
  }

  return { config, setConfig, error, reload };
}
