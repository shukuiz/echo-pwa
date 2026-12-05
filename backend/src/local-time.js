const localFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: process.env.ECHO_TZ || "Asia/Shanghai",
  calendar: "gregory",
  numberingSystem: "latn",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function localTime(at) {
  const { year, month, day, weekday, hour, minute } = Object.fromEntries(
    localFormatter.formatToParts(at).map(({ type, value }) => [type, value]),
  );
  return { date: `${year}-${month}-${day}`, weekday, time: `${hour}:${minute}` };
}
