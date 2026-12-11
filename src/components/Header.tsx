/** Always-visible bar: power, players, keep-awake reminder, IP. */
import { Copy, Eye, EyeOff, Play, RotateCw, Share2, Skull, Square, TriangleAlert } from "lucide-react";
import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { api, type Phase, type Server } from "../lib/api";
import { LOGOS } from "../lib/logos";
import Invite from "./Invite";
import { Button, Spinner, Toggle, toast, toastError } from "./ui";

interface Props {
  server: Server;
  phase: Phase | null;
  players: number;
  maxPlayers: string;
  port: string;
  keepAwake: boolean;
  onKeepAwake: (v: boolean) => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onKill: () => void;
}

export default function Header(p: Props) {
  const [ip, setIp] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [invite, setInvite] = useState(false);

  useEffect(() => {
    api.publicIp().then(setIp, () => setIp(null));
  }, []);

  const address = ip ? `${ip}:${p.port}` : null;
  const copy = () => address && navigator.clipboard.writeText(address).then(() => toast("Address copied"), toastError);

  return (
    <>
    <header className="flex flex-wrap items-center gap-3 border-b border-t-2 border-line border-t-[var(--accent)] bg-card/80 px-5 py-3 backdrop-blur">
      <img src={LOGOS[p.server.kind]} alt="" className="h-10 w-10 rounded-lg object-contain" />
      <div className="mr-1 min-w-0">
        <h2 className="truncate text-lg leading-tight">{p.server.name}</h2>
        <div className="font-mono text-xs text-muted">
          {p.server.kind} {p.server.mc_version}
        </div>
      </div>

      {p.phase === null ? (
        <Button tone="emerald" className="px-6 py-2.5 text-base" onClick={p.onStart}>
          <Play className="h-5 w-5" fill="currentColor" /> Start Server
        </Button>
      ) : (
        <>
          <Button tone="coral" className="px-6 py-2.5 text-base" disabled={p.phase === "stopping"} onClick={p.onStop}>
            {p.phase !== "running" && <Spinner />}
            {p.phase === "running" && <Square className="h-4 w-4" fill="currentColor" />}
            {p.phase === "stopping" ? "Stopping…" : "Stop Server"}
          </Button>
          <Button className="!px-3 !py-1.5 text-xs" disabled={p.phase !== "running"} onClick={p.onRestart}>
            <RotateCw className="h-3.5 w-3.5" /> Restart
          </Button>
          <Button className="!px-3 !py-1.5 text-xs text-coral" onClick={p.onKill}>
            <Skull className="h-3.5 w-3.5" /> Force-Kill
          </Button>
        </>
      )}

      <div className="flex items-center gap-2 rounded-full border border-line bg-raised px-3 py-1.5 font-mono text-xs">
        <span className="relative flex h-2.5 w-2.5">
          {p.phase === "running" && <motion.span className="absolute inset-0 rounded-full bg-emerald" animate={{ scale: [1, 2.2], opacity: [0.7, 0] }} transition={{ repeat: Infinity, duration: 1.4 }} />}
          <span className={`h-2.5 w-2.5 rounded-full ${p.phase === "running" ? "bg-emerald" : p.phase ? "bg-amber" : "bg-line"}`} />
        </span>
        {p.players} / {p.maxPlayers} Players
      </div>

      <Button className="ml-auto !px-3 !py-1.5 text-xs" onClick={() => setInvite(true)}>
        <Share2 className="h-3.5 w-3.5" /> Invite
      </Button>

      <div className="flex items-center gap-2 rounded-full border border-line bg-raised py-1 pl-3 pr-1 font-mono text-xs">
        <button type="button" title="Click to copy" onClick={() => void copy()} className={`transition ${visible ? "" : "blur-[5px]"}`}>
          {address ? (visible ? address : "000.000.000.000:00000") : "IP unavailable"}
        </button>
        <button type="button" aria-label={visible ? "Hide IP" : "Show IP"} aria-pressed={visible} onClick={() => setVisible(!visible)} className="rounded-full px-2 py-1 hover:bg-line">
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
        <button type="button" aria-label="Copy IP" disabled={!address} onClick={() => void copy()} className="flex items-center gap-1 rounded-full bg-line px-2 py-1 disabled:opacity-40">
          <Copy className="h-3.5 w-3.5" /> Copy
        </button>
      </div>

      <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-3 py-1.5 text-amber">
        <span className="flex items-center gap-1.5 text-xs">
          <TriangleAlert className="h-4 w-4 shrink-0" /> <span><b>PC Off = Server Off.</b> Keep your computer awake while friends play.</span>
        </span>
        <label className="flex items-center gap-2 text-xs font-semibold">
          Keep PC Awake
          <Toggle label="Keep PC Awake" on={p.keepAwake} onChange={p.onKeepAwake} />
        </label>
      </div>
    </header>
      {/* Outside the header: its backdrop blur would trap a fixed overlay. */}
      {invite && <Invite server={p.server} address={address} onClose={() => setInvite(false)} />}
    </>
  );
}
