import { albumFileUrl, albumThumbUrl, type AlbumItem } from "@/lib/api";

export default function AlbumThumb({ item }: { item: AlbumItem }) {
  const original = albumFileUrl(item.id);
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={albumThumbUrl(item.id)} alt={item.title || "相册图片"} loading="lazy" onError={event => {
    if (event.currentTarget.getAttribute("src") !== original) event.currentTarget.src = original;
  }} />;
}
