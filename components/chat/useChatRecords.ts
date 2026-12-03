import { useStore, charNameOf } from "@/lib/store";
import { createMemory } from "@/lib/memory";
import type { EchoAction } from "@/lib/echo-actions";
import { uid, type Msg } from "@/lib/model";

// 主聊天和一起听写入同一份记忆本、文件柜和聊天记录。
export function useChatRecords() {
  const { set, toast, settings } = useStore();
  return async (action: EchoAction, echoId: string) => {
    if (action.kind === "memory") {
      return createMemory({ kind: action.memKind, title: action.title, text: action.text })
        .then(({ item }) => {
          set("memory", items => items.some(m => m.id === item.id) ? items : [...items, item]);
          toast(`记到记忆本了：${action.title}`);
          return true;
        }).catch(error => { toast("这条没记上，等下再试"); throw error; });
    } else if (action.kind === "file") {
      const id = uid();
      set("files", files => [...files, { id, kind: "preset", name: action.name, content: action.content, at: Date.now(), via: "echo" }]);
      set("messages", messages => messages.map<Msg>(m => m.id === echoId && !m.card
        ? { ...m, card: { type: "file", fileId: id, name: action.name, kind: "preset", preview: action.content.slice(0, 200), content: action.content } } : m));
      toast(`${charNameOf(settings)} 发了个文件：${action.name}`);
      return true;
    }
    return false;
  };
}
