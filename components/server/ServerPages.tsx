"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { NativeChevron, NativePage, NativeSegments, NativeSwitch } from "@/components/NativePage";
import { api } from "@/lib/api";
import { duration, megabytes, percent, rate, storageSize, type ServerService } from "@/lib/server-data";
import { ServerRing, Sparkline, StatusDot } from "./ServerVisuals";
import { useServerPoll } from "./useServerPoll";
import "./server-page.css";

const SERVICES = "/server/services";

const STATE_LABEL = {
  running: "运行中", stopped: "已停止", failed: "失败", starting: "启动中", stopping: "停止中", unknown: "状态未知",
};

function serviceTone(state: ServerService["state"]) {
  return state === "running" ? "online" : state === "stopped" || state === "failed" ? "offline" : "unknown";
}

function serviceTiming(service: ServerService) {
  const label = STATE_LABEL[service.state];
  if (service.since === null || service.state === "unknown") return label;
  if (service.state === "running") return `运行 ${duration(service.since)}`;
  if (service.state === "stopped" || service.state === "failed") return `${label} · ${duration(service.since)}前`;
  return label;
}

function ServiceRows({ services }: { services: ServerService[] }) {
  return <div className="ios-group">
    {services.map((service) => <Link key={service.id} href={`${SERVICES}/${encodeURIComponent(service.id)}`} className="ios-row server-service-row">
      <StatusDot state={serviceTone(service.state)} />
      <span className="ios-row-text">{service.name}<small>{serviceTiming(service)}</small></span>
      <span className="ios-value">{megabytes(service.memoryBytes)}</span>
      <NativeChevron />
    </Link>)}
  </div>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="ios-card server-note">{children}</p>;
}

function Age({ sampledAt }: { sampledAt?: number }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    let timer: number | undefined;
    function sync() {
      window.clearInterval(timer);
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      timer = window.setInterval(() => setNow(Date.now()), 1_000);
    }
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return <span className="server-age">{sampledAt ? `${Math.max(0, Math.floor((now - sampledAt) / 1000))} 秒前` : "—"}</span>;
}

function Metric({ name, value, detail, children }: { name: string; value: string; detail: string; children?: ReactNode }) {
  return <section className="ios-card server-metric">
    <h2>{name}</h2>
    <strong>{value}</strong>
    <p>{detail}</p>
    {children}
  </section>;
}

export function ServerOverviewPage() {
  const overview = useServerPoll(api.serverOverview);
  const services = useServerPoll(api.serverServices);
  const data = overview?.data;
  const online = data?.supported && !overview?.error;
  const subtitle = <span className="server-subtitle">
    <StatusDot state={online ? "online" : overview?.error ? "offline" : "unknown"} />
    {online ? `在线 ${duration(data.uptime)} · 1 分钟负载 ${data.load?.toFixed(2) ?? "—"}` :
      overview?.error || (data ? "当前环境不支持系统采样" : "正在读取服务器状态")}
  </span>;

  return <NativePage title="服务器" className="server-page" sub={subtitle} right={<Age sampledAt={data?.supported ? data.at : undefined} />}>
    {data?.supported ? <>
      <div className="server-metrics">
        <Metric name="CPU" value={percent(data.cpu?.percent, 1)} detail={data.cpu?.cores ? `${data.cpu.cores} 核 · 近 2 分钟` : "等待采样"}>
          <Sparkline history={data.history} series={["cpuPercent"]} />
        </Metric>
        <Metric name="内存" value={megabytes(data.memory?.usedBytes)}
          detail={data.memory ? `共 ${megabytes(data.memory.totalBytes)} · ${percent(data.memory.percent)}` : "暂无数据"}>
          <Sparkline history={data.history} series={["memoryPercent"]} />
        </Metric>
        <Metric name="Swap" value={data.swap?.totalBytes === 0 ? "未启用" : megabytes(data.swap?.usedBytes)}
          detail={data.swap ? `共 ${megabytes(data.swap.totalBytes)} · ${percent(data.swap.percent)}` : "暂无数据"} />
        <Metric name="磁盘" value={data.disk ? storageSize(data.disk.usedBytes) : "—"}
          detail={data.disk ? `共 ${storageSize(data.disk.totalBytes)} · ${percent(data.disk.percent)}` : "暂无数据"}>
          {data.disk && <progress className="server-progress" aria-label="磁盘使用率" max={100} value={data.disk.percent} />}
        </Metric>
      </div>
      {data.network && <section className="ios-card server-network">
        <header>
          <h2>网络</h2>
          <div className="server-network-total"><span>累计 · 自后端启动</span>
            <span>下 {storageSize(data.network.totalDown)}　上 {storageSize(data.network.totalUp)}</span></div>
        </header>
        <div className="server-network-rates">
          <div><span><i />下行</span><strong>{rate(data.network.down)}</strong></div>
          <div><span><i />上行</span><strong>{rate(data.network.up)}</strong></div>
        </div>
        <Sparkline history={data.history} series={["down", "up"]}
          max={Math.max(1, ...data.history.map((point) => Math.max(point.down ?? 0, point.up ?? 0)))} />
      </section>}
    </> : <Note>{overview?.error || (data ? "当前环境不支持系统采样" : "正在读取 CPU、内存和网络…")}</Note>}
    <section className="server-section">
      <header className="ios-group-title">
        <h2>服务</h2>
        <Link className="server-all" href={SERVICES}>全部 <NativeChevron /></Link>
      </header>
      {services?.data?.supported && services.data.services.length ?
        <ServiceRows services={services.data.services.slice(0, 2)} /> :
        <Note>{services?.error || (services?.data ? "服务状态暂不可用" : "正在读取服务…")}</Note>}
    </section>
  </NativePage>;
}

export function ServerServicesPage() {
  const units = useServerPoll(api.serverServices);
  const codex = useServerPoll(api.serverCodex);
  return <NativePage title="服务" className="server-page" back="/server" backLabel="服务器">
    <section className="server-section" aria-label="服务列表">
      {units?.error && units.data?.supported && <Note>{units.error}</Note>}
      {units?.data?.supported && units.data.services.length ? <ServiceRows services={units.data.services} /> :
        <Note>{units?.error || (units?.data ? "服务状态暂不可用" : "正在读取服务…")}</Note>}
    </section>
    <section className="server-section">
      <h2 className="ios-group-title">Codex</h2>
      {codex?.data?.supported ? <div className="ios-group server-codex">
        <div className="server-quota">
          <ServerRing label="本周额度已用" value={codex.data.usedPercent} />
          <div><strong>本周额度已用</strong>{codex.data.usedPercent === null && <p>暂无额度记录</p>}</div>
        </div>
        <div className="server-tasks">
          <h3>正在跑的任务</h3>
          {codex.data.tasks.length ? <ul>{codex.data.tasks.map((task) => <li key={task.id}>
            <div><strong>{task.name}</strong><span>{duration(task.elapsed)}</span></div>
            {task.progress && <p>{task.progress}</p>}
          </li>)}</ul> : <p>空闲</p>}
          {codex.error && <p>{codex.error}</p>}
        </div>
      </div> : <Note>{codex?.error || (codex?.data ? "当前环境不支持 Codex 状态读取" : "正在读取 Codex 状态…")}</Note>}
    </section>
  </NativePage>;
}

const LOG_FILTERS = [{ value: "all", label: "全部" }, { value: "errors", label: "只看出错" }] as const;

export function ServerDetailPage({ id }: { id: string }) {
  const [filter, setFilter] = useState<"all" | "errors">("all");
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const units = useServerPoll(api.serverServices);
  const readLogs = useCallback((signal: AbortSignal) => api.serverLogs(id, filter === "errors", signal), [id, filter]);
  const logs = useServerPoll(readLogs);
  const lines = logs?.data?.lines;
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = 0;
  }, [follow, lines, filter]);

  const unit = units?.data?.services.find((service) => service.id === id);
  const subtitle = unit ? <span className="server-subtitle">
    <StatusDot state={serviceTone(unit.state)} />
    {STATE_LABEL[unit.state]} · 内存 {megabytes(unit.memoryBytes)} · CPU {percent(unit.cpuPercent, 1)}
  </span> : units?.error || (units?.data ? "服务状态暂不可用" : "正在读取服务状态");
  const seen = new Map<string, number>();

  return <NativePage title={unit?.name ?? "服务详情"} className="server-page" back={SERVICES} backLabel="服务" sub={subtitle}>
    <NativeSegments label="日志筛选" value={filter} options={[...LOG_FILTERS]} onChange={setFilter} />
    <section className="server-section">
      <header className="server-log-header">
        <h2>最近 50 行<span>最新在上</span></h2>
        <div><span>自动滚动</span><NativeSwitch label="自动滚动" checked={follow} onChange={setFollow} /></div>
      </header>
      {logs?.error && !!lines?.length && <Note>{logs.error}</Note>}
      <div ref={box} className="server-log" tabIndex={0} role="region" aria-label="服务日志">
        {lines?.length ? <ol>{lines.map((line) => {
          const count = seen.get(line) ?? 0;
          seen.set(line, count + 1);
          const time = line.match(/^\d{4}-\d{2}-\d{2}T\S+/)?.[0];
          return <li key={`${count}:${line}`}>{time ? <><time>{time}</time>{line.slice(time.length)}</> : line}</li>;
        })}</ol> : <p>{logs?.error || (logs?.data ? logs.data.supported ?
          (filter === "errors" ? "暂无错误日志" : "暂无日志") : "日志暂不可用" : "正在读取日志…")}</p>}
      </div>
    </section>
  </NativePage>;
}
