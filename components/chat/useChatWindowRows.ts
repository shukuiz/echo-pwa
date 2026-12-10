import { useLayoutEffect, useRef, useState, useTransition } from "react";
import type { Msg } from "@/lib/model";
import { chatRenderStart, olderChatStart, revealChatStart } from "@/lib/chat-render-window";

type Boundary = { windowKey: string; id?: string };
type Jump = Boundary & { id: string; part?: number };

export function useChatWindowRows(messages: Msg[], windowKey: string) {
  const [boundary, setBoundary] = useState<Boundary>();
  const [jump, setJump] = useState<Jump>();
  const [prepending, startPrepend] = useTransition();
  const previous = useRef<{ key: string; messages: Msg[] }>();
  const loading = useRef(false);
  const flash = useRef<{ row: HTMLElement; timer: ReturnType<typeof setTimeout> }>();
  const viewportRef = useRef<HTMLDivElement>(null);
  const firstId = boundary?.windowKey === windowKey ? boundary.id : undefined;
  const start = chatRenderStart(messages, firstId, previous.current?.key === windowKey ? previous.current.messages : undefined);

  useLayoutEffect(() => {
    previous.current = { key: windowKey, messages };
    const mountedFirst = messages[start]?.id;
    if (boundary?.windowKey !== windowKey || mountedFirst !== boundary.id) {
      setBoundary({ windowKey, id: mountedFirst });
    }
    loading.current = false;
  }, [boundary, messages, start, windowKey]);

  useLayoutEffect(() => {
    if (!jump || jump.windowKey !== windowKey) return;
    const frame = requestAnimationFrame(() => {
      const row = document.getElementById("msg-" + jump.id);
      if (!row) {
        setJump(current => current === jump ? undefined : current);
        return;
      }
      viewportRef.current?.dispatchEvent(new Event("message-scroller:release"));
      const target = jump.part === undefined ? row : row.querySelector<HTMLElement>(`.ec-bubbles [data-part="${jump.part}"]`) ?? row;
      target.scrollIntoView({ block: "center" });
      if (flash.current) {
        clearTimeout(flash.current.timer);
        flash.current.row.classList.remove("flash");
      }
      row.classList.add("flash");
      flash.current = { row, timer: setTimeout(() => row.classList.remove("flash"), 1500) };
      setJump(current => current === jump ? undefined : current);
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, start, windowKey]);

  useLayoutEffect(() => () => {
    if (flash.current) clearTimeout(flash.current.timer);
  }, []);

  function loadOlder() {
    if (start === 0 || loading.current || prepending) return;
    loading.current = true;
    viewportRef.current?.dispatchEvent(new Event("message-scroller:release"));
    startPrepend(() => setBoundary({ windowKey, id: messages[olderChatStart(start)]?.id }));
  }

  function trimAtEnd() {
    if (jump?.windowKey === windowKey) return;
    const latest = chatRenderStart(messages);
    if (latest > start) setBoundary({ windowKey, id: messages[latest].id });
  }

  function jumpTo(id: string, part?: number, fallback?: string) {
    const target = [id, fallback].find(key => key && messages.some(row => row.id === key));
    if (!target) return false;
    viewportRef.current?.dispatchEvent(new Event("message-scroller:release"));
    const next = revealChatStart(messages, start, target);
    if (next !== start) setBoundary({ windowKey, id: messages[next].id });
    setJump({ windowKey, id: target, part: target === id ? part : undefined });
    return true;
  }

  return { start, viewportRef, loadOlder, trimAtEnd, jumpTo, prepending };
}
