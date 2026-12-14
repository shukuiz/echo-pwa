export const rooms = { bed: "烛夜卧室", snow: "雪崖花房", wt: "酒红烛室", dome: "穹顶厅" };
export type OfflineRoom = keyof typeof rooms;
export const poster = (room: OfflineRoom) => "/offline/" + room + ".jpg";
