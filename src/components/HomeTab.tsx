/** Live console and performance cards. */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type Phase, type Server, type Stats, type SystemInfo } from "../lib/api";
import { formatBytes, logLevel, parseSpans, playerOf, type Level } from "../lib/text";
import Empty from "./Empty";
import { Spans } from "./MotdEditor";
import { Button, Spinner, toastError } from "./ui";

export interface Line {
  n: number;
  text: string;
}

const BADGE: Record<Level, string> = { INFO: "bg-line text-muted", WARN: "bg-amber/20 text-amber", ERROR: "bg-coral/20 text-coral" };

const Row = memo(function Row({ text }: { text: string }) {
  const level = logLevel(text);
  const player = playerOf(text);
  return (
    <div className="flex gap-2 whitespace-pre-wrap break-all py-px">
      <span className={`h-4 w-11 shrink-0 rounded text-center text-[10px] font-bold leading-4 ${BADGE[level]}`}>{level}</span>
      {player && <img src={`https://minotar.net/avatar/${player}/16`} alt="" width={16} height={16} className="mt-px h-4 w-4 shrink-0 rounded-sm" onError={(e) => (e.currentTarget.style.display = "none")} />}
      <span className={level === "ERROR" ? "text-coral" : level === "WARN" ? "text-amber" : ""}>
        <Spans spans={parseSpans(text)} />
      </span>
    </div>
  );
});

function Console({ server, lines, phase }: { server: Server; lines: Line[]; phase: Phase | null }) {
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<Level | "ALL">("ALL");
  const [follow, setFollow] = useState(true);
  const [input, setInput] = useState("");
  const history = useRef<string[]>([]);
  const cursor = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => {
    const q = query.toLowerCase();
    return lines.filter((l) => (level === "ALL" || logLevel(l.text) === level) && (!q || l.text.toLowerCase().includes(q)));
  }, [lines, query, level]);

  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown, follow]);

  const send = () => {
    if (!input.trim()) return;
    history.current.push(input);
    cursor.current = history.current.length;
    api.command(server.id, input).catch(toastError);
    setInput("");
  };

  const recall = (step: number) => {
    cursor.current = Math.min(history.current.length, Math.max(0, cursor.current + step));
    setInput(history.current[cursor.current] ?? "");
  };

  return (
    <section className="glass flex min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line p-2">
        <input className="field !py-1" placeholder="Search console" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Log level" className="field !w-28 !py-1" value={level} onChange={(e) => setLevel(e.target.value as Level | "ALL")}>
          {["ALL", "INFO", "WARN", "ERROR"].map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
        <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" className="accent-emerald" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Auto-scroll
        </label>
      </div>
      <div ref={box} className="selectable min-h-0 flex-1 overflow-auto bg-canvas/60 p-2 font-mono text-xs">
        {shown.length === 0 &&
          (lines.length ? (
            <div className="p-4 text-muted">Nothing matches your filter.</div>
          ) : (
            <Empty mood={phase ? "online" : "sleep"} title={phase ? "Waiting for the first log line" : "The server is off"}>
              {phase ? "Kubo is listening." : "Press Start Server to see its log here."}
            </Empty>
          ))}
        {shown.map((l) => (
          <Row key={l.n} text={l.text} />
        ))}
      </div>
      <form
        className="flex gap-2 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          className="field font-mono"
          aria-label="Server command"
          disabled={!phase}
          placeholder={phase ? "Type a command, e.g. say hello" : "Server is offline"}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp") {
              e.preventDefault();
              recall(-1);
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              recall(1);
            }
          }}
        />
        <Button type="submit" tone="amethyst" disabled={!phase}>
          Send
        </Button>
      </form>
    </section>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="glass p-3">
      <div className="mb-1 text-xs font-semibold text-muted">{title}</div>
      {children}
    </div>
  );
}

function Spark({ values, max }: { values: number[]; max: number }) {
  const points = values.map((v, i) => `${(i / 39) * 100},${30 - Math.min(1, v / max) * 28}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-1 h-8 w-full" aria-hidden>
      <polyline points={points} fill="none" stroke="#2CE59B" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const grade = (good: boolean, ok: boolean) => (good ? "text-emerald" : ok ? "text-amber" : "text-coral");

export default function HomeTab({
  server,
  lines,
  phase,
  stats,
  ramHistory,
  port,
}: {
  server: Server;
  lines: Line[];
  phase: Phase | null;
  stats: Stats | null;
  ramHistory: number[];
  port: string;
}) {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [external, setExternal] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => api.systemInfo(server.id).then((i) => alive && setInfo(i), () => {});
    load();
    // Walking the folder is the expensive part, so refresh it slowly.
    const timer = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [server.id]);

  const checkExternal = async () => {
    setExternal("…");
    const r = await api.checkPort(Number(port)).catch(() => null);
    setExternal(r?.status === "open" ? "Reachable" : r?.status === "closed" ? "Unreachable" : "Check failed");
  };

  const ram = stats?.ram_used_mb ?? 0;
  const ratio = Math.min(1, ram / server.ram_mb);
  const tps = stats?.tps ?? null;
  const mspt = stats?.mspt ?? null;

  return (
    <div className="grid h-full grid-cols-[1fr_17rem] gap-3">
      <Console server={server} lines={lines} phase={phase} />
      <div className="space-y-3 overflow-y-auto">
        <Card title="RAM Usage">
          <div className="font-mono text-lg">
            {ram} <span className="text-xs text-muted">/ {server.ram_mb} MB</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-line">
            <div className={`h-full transition-all ${ratio > 0.95 ? "bg-coral" : ratio > 0.85 ? "bg-amber" : "bg-emerald"}`} style={{ width: `${ratio * 100}%` }} />
          </div>
          <Spark values={ramHistory} max={server.ram_mb} />
        </Card>
        <Card title="Disk Space">
          {info ? (
            <>
              <div className="font-mono text-lg">{formatBytes(info.folder_bytes)}</div>
              <div className="text-xs text-muted">server folder · {formatBytes(info.disk_free_bytes)} free on drive</div>
            </>
          ) : (
            <Spinner />
          )}
        </Card>
        <Card title="TPS & Tick Time">
          <div className="flex items-baseline justify-between font-mono">
            <span className={`text-2xl ${tps === null ? "text-muted" : grade(tps >= 18, tps >= 15)}`}>
              {tps === null ? "N/A" : tps.toFixed(1)}
              <span className="text-xs text-muted"> / 20 TPS</span>
            </span>
          </div>
          <div className={`font-mono text-sm ${mspt === null ? "text-muted" : grade(mspt <= 40, mspt <= 50)}`}>{mspt === null ? "N/A" : mspt.toFixed(1)} MSPT</div>
        </Card>
        <Card title="Ping / Latency">
          <dl className="space-y-1 font-mono text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">Local query</dt>
              <dd>{stats?.ping_ms != null ? `${stats.ping_ms} ms` : "N/A"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Internet</dt>
              <dd>{stats?.internet_ms != null ? `${stats.internet_ms} ms` : "N/A"}</dd>
            </div>
          </dl>
          <Button className="mt-2 w-full !py-1 text-xs" disabled={phase !== "running" || external === "…"} onClick={() => void checkExternal()}>
            {external ?? "Test from internet"}
          </Button>
        </Card>
      </div>
    </div>
  );
}
