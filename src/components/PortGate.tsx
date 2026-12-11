/** Creation is locked until the port is reachable from the internet. */
import { Lock, RefreshCw } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { api, type PortResult } from "../lib/api";
import { youtube } from "../lib/logos";
import { Button, Spinner } from "./ui";

const GUIDE = "https://www.youtube.com/results?search_query=how+to+port+forward+minecraft+server";

export default function PortGate({ folder, onPass, onCancel }: { folder: string; onPass: (port: number) => void; onCancel: () => void }) {
  const [port, setPort] = useState("25565");
  const [result, setResult] = useState<(PortResult & { port: number }) | null>(null);
  const [checking, setChecking] = useState(false);
  const started = useRef(false);
  const number = Number(port);
  const valid = Number.isInteger(number) && number >= 1024 && number <= 65535;
  const current = result?.port === number ? result : null;

  const check = async () => {
    setChecking(true);
    setResult(null);
    const outcome = await api.checkPort(number).catch((e): PortResult => ({ status: "unknown", detail: String(e) }));
    setResult({ ...outcome, port: number });
    setChecking(false);
  };

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void check();
    }
  }, []);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 py-10">
      <div>
        <h1 className="text-2xl">Check your port forwarding</h1>
        <p className="selectable mt-1 text-xs text-muted">Server folder: {folder}</p>
      </div>
      <div className="glass p-6">
        <label className="mb-1 block text-muted" htmlFor="port">
          Server port
        </label>
        <div className="flex gap-2">
          <input id="port" className="field font-mono" inputMode="numeric" value={port} disabled={checking} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
          <Button disabled={!valid || checking} onClick={check}>
            {checking ? <Spinner /> : <RefreshCw className="h-4 w-4" />}
            {checking ? "Checking" : "Re-check Port"}
          </Button>
        </div>

        <div className="mt-5 min-h-24" aria-live="polite">
          {checking && <p className="text-muted">Checking whether port {port} can be reached from the internet…</p>}
          {current?.status === "open" && (
            <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", bounce: 0.6 }} className="flex items-center gap-3 text-emerald">
              <svg viewBox="0 0 40 40" className="h-10 w-10" aria-hidden>
                <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" strokeWidth="3" />
                <motion.path d="M11 21l6 6 12-13" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" {...({ initial: { pathLength: 0 }, animate: { pathLength: 1 }, transition: { delay: 0.2 } } as object)} />
              </svg>
              <span className="font-head text-lg font-bold">Port {number} is open.</span>
            </motion.div>
          )}
          {current?.status === "closed" && (
            <div className="space-y-2">
              <p className="font-head font-bold text-coral">Port {number} is closed.</p>
              <p>
                Turn on port forwarding in your <b>router</b> first. Kyrion sets up the server but can't change your router settings.
              </p>
              <p className="text-muted">
                If Windows Firewall asked about Kyrion, choose <b>Allow</b>. Some internet providers block all incoming connections (this is called CGNAT).
              </p>
              <p className="selectable text-xs text-muted">{current.detail}</p>
            </div>
          )}
          {current?.status === "unknown" && (
            <div className="space-y-2">
              <p className="font-head font-bold text-amber">Could not verify the port.</p>
              <p className="selectable text-muted">{current.detail}</p>
              <p className="text-muted">The checking service didn't answer, so your router may be fine. You can continue, but friends might not be able to join.</p>
            </div>
          )}
        </div>

        <Button tone="amethyst" className="mt-3 w-full" onClick={() => void openUrl(GUIDE)}>
          <img src={youtube} alt="YouTube" className="h-5 w-5 rounded" /> Watch how to port forward a Minecraft server
        </Button>
      </div>
      <div className="flex justify-between">
        <Button onClick={onCancel}>Cancel</Button>
        {current?.status === "unknown" ? (
          <Button onClick={() => onPass(number)}>Continue anyway</Button>
        ) : (
          <Button tone="emerald" disabled={current?.status !== "open"} onClick={() => onPass(number)}>
            {current?.status !== "open" && <Lock className="h-4 w-4" />}
            Continue
          </Button>
        )}
      </div>
    </div>
  );
}
