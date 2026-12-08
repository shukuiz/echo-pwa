"use client";

import { useState, type ImgHTMLAttributes } from "react";
import { lehuiApi } from "@/lib/lehui";

type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { imageId: string };

export function LehuiImage(props: ImageProps) {
  return <ImageWithRetry key={props.imageId} {...props} />;
}

function ImageWithRetry({ imageId, alt = "", className, onLoad, ...props }: ImageProps) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return <span className="lehui-image-wrap">
    {/* eslint-disable-next-line @next/next/no-img-element -- 旧图走同源鉴权接口，需要原样处理错误和重试 */}
    <img {...props} key={`${imageId}:${attempt}`} className={className} src={`${lehuiApi.image(imageId)}${attempt ? `?retry=${attempt}` : ""}`}
      alt={failed ? "图片未能加载" : alt} onLoad={onLoad} onError={() => setFailed(true)} />
    {failed && <button type="button" className="lehui-image-retry" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>图片没加载出来，点一下重试</button>}
  </span>;
}
