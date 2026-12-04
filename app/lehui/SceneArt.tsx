import { memo, useId } from "react";
import { lehuiApi, type WorldDraft } from "@/lib/lehui";

function trainArt() {
  let seed = 73;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  function skyline(base: number, depth: number, width: number) {
    let windows = "", lights = "", antennas = "";
    const buildings: { path: string; fill: string }[] = [];
    for (let x = 0; x < width;) {
      const w = 12 + Math.floor(random() * 24);
      const h = 18 + Math.floor(random() * depth);
      const y = base - h;
      buildings.push({ fill: random() < .42 ? "#72618c" : "#211d40", path: `M${x} ${base}V${y + 3}h3v-3h${w - 8}v3h5v${h - 3}Z` });
      if (h > 71 && random() > .46) antennas += `M${x + w - 6} ${y}v-9m-3 3h6`;
      for (let yy = y + 9; yy < base - 3; yy += 6) {
        for (let xx = x + 4; xx < x + w - 3; xx += 5) {
          const lit = random();
          if (lit > .86) lights += `M${xx} ${yy}h2.5`;
          else if (lit > .46) windows += `M${xx} ${yy}h1.5`;
        }
      }
      x += w + 2 + Math.floor(random() * 3);
    }
    return <>{buildings.map(row => <path key={row.path} d={row.path} fill={row.fill} />)}
      <path d={antennas} stroke="#72618c" fill="none" />
      <path d={windows} stroke="#f8abd9" strokeWidth=".75" opacity=".36" />
      <path d={lights} stroke="#f8abd9" opacity=".87" />
    </>;
  }
  const far = skyline(265, 74, 444), near = skyline(279, 94, 500);
  const bokeh = Array.from({ length: 40 }, (_, index) => <circle key={index}
    cx={Math.round(random() * 450)} cy={204 + Math.round(random() * 117)}
    r={.6 + random() * 2.1} fill="#f8abd9" opacity={.14 + random() * .44} />);
  return { far, near, bokeh };
}

const train = trainArt();

function Train({ animated }: { animated: boolean }) {
  const id = useId().replace(/:/g, "");
  const fill = (name: string) => `url(#${id}-${name})`;
  return <svg viewBox="0 0 420 480" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id={id + "-sky"} x2="0" y2="1"><stop stopColor="#16102e" /><stop offset=".54" stopColor="#463463" /><stop offset="1" stopColor="#946087" /></linearGradient>
      <linearGradient id={id + "-frame"} x2="0" y2="1"><stop stopColor="#16102e" /><stop offset=".48" stopColor="#211d40" /><stop offset=".78" stopColor="#54426f" /><stop offset="1" stopColor="#22213d" /></linearGradient>
      <linearGradient id={id + "-seat"} x2=".7" y2="1"><stop stopColor="#72618c" /><stop offset=".25" stopColor="#54426f" /><stop offset="1" stopColor="#22213d" /></linearGradient>
      <linearGradient id={id + "-street"} x2="0" y2="1"><stop stopColor="#211d40" /><stop offset="1" stopColor="#16102e" /></linearGradient>
      <radialGradient id={id + "-glow"}><stop stopColor="#f8abd9" stopOpacity=".52" /><stop offset=".36" stopColor="#f8abd9" stopOpacity=".16" /><stop offset="1" stopColor="#f8abd9" stopOpacity="0" /></radialGradient>
      <clipPath id={id + "-window"}><rect x="18" y="78" width="384" height="250" rx="26" /></clipPath>
      <pattern id={id + "-rain"} width="18" height="54" patternUnits="userSpaceOnUse">
        <path d="M12 8l-2 6M3 31l-1.6 4.8M16 46l-1.5 4.5" stroke="#ece0ff" strokeOpacity=".2" strokeWidth=".65" />
      </pattern>
    </defs>
    <rect width="420" height="480" fill={fill("frame")} />
    <path d="M0 42 420 20M0 55l420-17M0 65l420-10" stroke="#72618c" strokeOpacity=".33" strokeWidth="2" />
    <rect x="8" y="68" width="404" height="271" rx="32" fill="#22213d" stroke="#72618c" strokeWidth="2" />
    <g clipPath={fill("window")}>
      <rect width="420" height="330" fill={fill("sky")} />
      <ellipse cx="245" cy="185" rx="250" ry="143" fill={fill("glow")} />
      <g opacity=".42">{train.far}</g>
      <g className={animated ? "city-drift" : undefined}>{train.near}<g transform="translate(500)">{train.near}</g></g>
      <path d="M0 277Q100 270 206 277T420 274V480H0Z" fill={fill("street")} />
      <g className={animated ? "rail-drift" : undefined}>
        <path d="M-110 301 510 282m-620 30 620-18m-620 32 620-19m-620 30 620-18" stroke="#72618c" strokeWidth="2" opacity=".54" />
        {train.bokeh}
      </g>
      <rect className={animated ? "rain-drift" : undefined} x="-40" y="-60" width="510" height="425" fill={fill("rain")} />
      <path d="M2 119q190-62 421-20M-4 141q174-46 436-26M20 323q224-15 390-19" fill="none" stroke="#f1d5ff" strokeOpacity=".1" strokeWidth="2" />
    </g>
    <rect x="18" y="78" width="384" height="250" rx="26" fill="none" stroke="#100e1a" strokeWidth="2" opacity=".75" />
    <path d="M0 343h420v19H0Z" fill="#22213d" />
    <path d="M0 347h410l10-7M0 354h420" fill="none" stroke="#72618c" strokeWidth="1.8" />
    <path d="M-29 386Q3 358 97 367q28 4 31 22l9 23 173-43 122 30v81H-29Z" fill={fill("seat")} stroke="#72618c" strokeWidth="2" />
    <path d="M-19 398q35-29 107-24 24 3 29 19l8 23-41 64H-10Z" fill="#211d40" opacity=".62" />
    <path d="m126 414 183-37 119 26M89 480l34-57m-132-16q61-25 114-14m-115 26q59-22 111-17m-113 30q56-23 108-21" fill="none" stroke="#72618c" strokeOpacity=".72" />
    <g transform="translate(304 392)">
      <ellipse cx="10" cy="34" rx="40" ry="8" fill="#090610" opacity=".23" />
      <path d="M-17 12c0-32 48-32 48 0" fill="none" stroke="#131323" strokeWidth="5" strokeLinecap="round" />
      <path d="M-17 11c0-32 48-32 48 0" fill="none" stroke="#72618c" strokeWidth="1.4" />
      <rect x="-22" y="6" width="13" height="21" rx="4.5" fill="#22213d" stroke="#161321" strokeWidth="1.7" />
      <rect x="24" y="6" width="13" height="21" rx="4.5" fill="#22213d" stroke="#161321" strokeWidth="1.7" />
      <path d="M32 27c-1 20 18 9 26 20m-79-35v9m55-9v9" fill="none" stroke="#1a1728" strokeWidth="1.5" strokeLinecap="round" />
    </g>
  </svg>;
}

export const SceneArt = memo(function SceneArt({ imageId, animated = false }: { imageId?: string; animated?: boolean }) {
  return <span className="art" aria-hidden="true">
    {imageId ? <span className="scene-image" >
      <Train animated={false} /><span className="generated-image" style={{ backgroundImage: `url("${lehuiApi.image(imageId)}")` }} />
    </span> : <Train animated={animated} />}
  </span>;
});

export const RecordArt = memo(function RecordArt({ world }: { world: WorldDraft }) {
  return <span className="record" aria-hidden="true">
    <span className="surface" /><span className="label"><SceneArt imageId={world.imageId} /></span>
  </span>;
});
