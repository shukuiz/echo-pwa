import type { Scene } from "./scene";

const posters = ["bed", "snow", "dome"] as const;

export default function Stage({ scene }: { scene: Scene }) {
  return <div className="of-stage" data-light={scene.light} aria-hidden>
    {posters.map(room => <div key={room} data-room={room} data-active={room === (scene.room === "wt" ? "dome" : scene.room)} />)}
  </div>;
}
