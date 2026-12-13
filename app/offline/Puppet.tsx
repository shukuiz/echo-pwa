import { useEffect, useRef } from "react";
import { unzipSync, strFromU8 } from "fflate";
import { apiUrl } from "@/lib/api";
import * as PIXI from "pixi.js";
let core: Promise<void> | undefined;
function runtime() {
  if (!core)
    core = new Promise((resolve, reject) => {
      Object.assign(window, { PIXI });
      const script = document.createElement("script");
      script.src = apiUrl("/api/offline/cubism-core");
      script.onload = () => resolve();
      script.onerror = () => reject(Error("请在后端安装 Cubism Core"));
      document.head.appendChild(script);
    });
  return core;
}
export default function Puppet({
  src,
  talk,
  mood,
  warn,
}: {
  src: string;
  talk: boolean;
  mood: string;
  warn: (s: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    state = useRef({ talk, mood });
  state.current = { talk, mood };
  useEffect(() => {
    let active = true,
      app: PIXI.Application | undefined;
    const urls: string[] = [];
    async function start() {
      await runtime();
      const { Live2DModel } = await import("pixi-live2d-display/cubism4");
      let size = 0;
      const zip = unzipSync(new Uint8Array(await (await fetch(src)).arrayBuffer()), {
        filter: (f) => {
          if ((size += f.originalSize) > 120000000) throw Error("模型过大");
          return true;
        },
      });
      const path = Object.keys(zip).find((n) => n.endsWith(".model3.json"));
      if (!path) throw Error("需要含 .model3.json 的 ZIP");
      const data = JSON.parse(strFromU8(zip[path]));
      const resolve = (ref: string) => {
        const file = zip[path.slice(0, path.lastIndexOf("/") + 1) + ref.replace(/^\.\//, "")];
        if (!file) throw Error("模型缺少 " + ref);
        const url = URL.createObjectURL(new Blob([file]));
        urls.push(url);
        return url;
      };
      const f = data.FileReferences;
      data.FileReferences = {
        Moc: resolve(f.Moc),
        Textures: f.Textures.map(resolve),
        Expressions: f.Expressions?.map((x: { Name: string; File: string }) => ({
          Name: x.Name,
          File: resolve(x.File),
        })),
      };
      data.url = location.href;
      if (!active) return;
      const model = await Live2DModel.from(data);
      if (!active) {
        model.destroy();
        return;
      }
      const el = host.current!;
      app = new PIXI.Application({
        resizeTo: el,
        backgroundAlpha: 0,
        resolution: devicePixelRatio,
        autoDensity: true,
        antialias: true,
      });
      el.appendChild(app.view);
      app.stage.addChild(model);
      model.anchor.set(0.5, 0.5);
      const scale = Math.min(el.clientWidth / model.width, el.clientHeight / model.height);
      model.scale.set(scale);
      model.position.set(el.clientWidth / 2, el.clientHeight / 2);
      let last = "";
      app.ticker.add(() => {
        if (last !== state.current.mood) {
          last = state.current.mood;
          void model.expression(last);
        }
        (
          model.internalModel.coreModel as { setParameterValueById: (key: string, value: number) => void }
        ).setParameterValueById(
          "ParamMouthOpenY",
          state.current.talk ? 0.45 + 0.38 * Math.sin(performance.now() * 0.023) : 0,
        );
      });
    }
    start().catch((e) => {
      if (active) warn(e.message);
    });
    return () => {
      active = false;
      app?.destroy(true, { children: true, texture: true, baseTexture: true });
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [src, warn]);
  return <div className="of-puppet" ref={host} />;
}
