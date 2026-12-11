/** Four steps: type, version, settings, install + celebration. */
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { api, type Kind, type McVersion, type Server } from "../lib/api";
import { LOGOS } from "../lib/logos";
import { defaultsFor } from "../lib/settings";
import { ordinal } from "../lib/text";
import Kubo, { Confetti, Fireworks, hatFor } from "./Kubo";
import SettingsForm, { type SettingsValue } from "./SettingsForm";
import Tutorial, { type Tip } from "./Tutorial";
import { Button, Spinner, toastError } from "./ui";

export const KINDS: { kind: Kind; name: string; blurb: string; group: "Modded" | "Plugins" }[] = [
  { kind: "fabric", name: "Fabric", blurb: "A small mod loader that updates quickly.", group: "Modded" },
  { kind: "forge", name: "Forge", blurb: "Used by many large modpacks.", group: "Modded" },
  { kind: "neoforge", name: "NeoForge", blurb: "A newer project that grew out of Forge.", group: "Modded" },
  { kind: "paper", name: "Paper", blurb: "Runs most plugins and performs well.", group: "Plugins" },
  { kind: "purpur", name: "Purpur", blurb: "Paper with many extra settings.", group: "Plugins" },
  { kind: "bukkit", name: "CraftBukkit", blurb: "The original plugin server. Kyrion builds it on your PC.", group: "Plugins" },
  { kind: "sponge", name: "Sponge", blurb: "Uses its own plugin system.", group: "Plugins" },
  { kind: "spigot", name: "Spigot", blurb: "A faster Bukkit. Kyrion builds it on your PC.", group: "Plugins" },
];

const STAGES = [
  ["java", "Java"],
  ["download", "Download"],
  ["install", "Install"],
  ["config", "Configure"],
] as const;

const TIPS: Tip[][] = [
  [
    { target: "Modded", text: "Modded servers change the game with new blocks and mobs. Everyone who joins needs the same mods." },
    { target: "Plugins", text: "Plugins add commands and features. Friends can join with normal Minecraft. If you're not sure, pick Paper." },
  ],
  [{ target: "versions", text: "Your friends need to play this same version. The newest stable one is already selected." }],
  [
    { target: "name", text: "Only you see this name, inside Kyrion." },
    { target: "icon", text: "The little picture players see in their server list." },
    { target: "motd", text: "The message players see under your server. Click a color, then type." },
    { target: "ram", text: "How much memory the server can use. 4 GB is fine for a few friends. Mods need more." },
    { target: "online-mode", text: "Leave this off unless a friend has no paid account. When it's on, anyone can join under any name." },
    { target: "white-list", text: "Turn this on so only people on your list can join." },
    { target: "view-distance", text: "How far players can see. Lower it if the server lags." },
    { target: "server-port", text: "Use the same port you forwarded on your router." },
  ],
  [{ target: "eula", text: "Accept Mojang's EULA, then press Create Server." }],
];

interface Props {
  folder: string;
  port: number;
  tutorial: boolean;
  onSkipTutorial: () => void;
  onCancel: () => void;
  onCreated: () => void;
  onOpen: (server: Server) => void;
  onBusy: (busy: boolean) => void;
}

export default function Wizard({ folder, port, tutorial, onSkipTutorial, onCancel, onCreated, onOpen, onBusy }: Props) {
  const [step, setStep] = useState(0);
  const [kind, setKind] = useState<Kind>("paper");
  const [versions, setVersions] = useState<McVersion[] | null>(null);
  const [error, setError] = useState("");
  const [mc, setMc] = useState("");
  const [query, setQuery] = useState("");
  const [snapshots, setSnapshots] = useState(false);
  const [maxRam, setMaxRam] = useState(4096);
  const [target, setTarget] = useState(folder);
  const [settings, setSettings] = useState<SettingsValue>({ name: "My Server", ramMb: 4096, props: {}, icon: null, iconSource: null });
  const [eula, setEula] = useState(false);
  const [checkedPort, setCheckedPort] = useState(port);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState({ stage: "java", progress: 0, message: "" });
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState<{ server: Server; total: number } | null>(null);
  const logEnd = useRef<HTMLDivElement>(null);
  const request = useRef(0);

  useEffect(() => {
    api.systemInfo(null).then((i) => {
      setMaxRam(i.max_server_ram_mb);
      setSettings((s) => ({ ...s, ramMb: Math.min(4096, i.max_server_ram_mb) }));
    }, toastError);
    const un = listen<{ stage: string; progress: number; message: string }>("install-progress", ({ payload }) => {
      setProgress((p) => ({ ...payload, progress: payload.progress < 0 ? p.progress : payload.progress }));
      if (payload.progress < 0) setLog((l) => [...l.slice(-199), payload.message]);
    });
    return () => void un.then((f) => f());
  }, []);

  useEffect(() => {
    // Braces matter: scrollIntoView() returns a Promise, which React would call as a cleanup and crash.
    logEnd.current?.scrollIntoView();
  }, [log]);

  const loadVersions = (k: Kind) => {
    const mine = ++request.current;
    setKind(k);
    setVersions(null);
    setError("");
    setMc("");
    setQuery("");
    setStep(1);
    api.versions(k).then(
      (list) => {
        if (request.current !== mine) return;
        setVersions(list);
        setMc(list.find((v) => v.stable)?.id ?? list[0]?.id ?? "");
      },
      (e) => request.current === mine && setError(String(e)),
    );
  };

  const toSettings = () => {
    // Keep what the user already typed; only fill what this version adds.
    setSettings((s) => ({ ...s, props: { ...defaultsFor(mc), "server-port": String(port), ...s.props } }));
    setStep(2);
  };

  const chosenPort = Number(settings.props["server-port"] ?? port);

  const toInstall = async () => {
    if (chosenPort !== checkedPort) {
      setChecking(true);
      const check = await api.checkPort(chosenPort).catch(() => ({ status: "unknown" as const, detail: "" }));
      setChecking(false);
      if (check.status === "closed") return toastError(`Port ${chosenPort} is closed. Forward it on your router or go back to ${checkedPort}.`);
      setCheckedPort(chosenPort);
    }
    setTarget(await api.inspectFolder(folder, settings.name));
    setStep(3);
  };

  const install = async () => {
    setInstalling(true);
    onBusy(true);
    setError("");
    setLog([]);
    setProgress({ stage: "java", progress: 0, message: "Starting" });
    try {
      const created = await api.createServer({
        name: settings.name,
        kind,
        mcVersion: mc,
        folder,
        ramMb: settings.ramMb,
        properties: settings.props,
        iconSource: settings.iconSource,
        eulaAccepted: eula,
      });
      setResult(created);
      onCreated();
    } catch (e) {
      setError(String(e));
    }
    setInstalling(false);
    onBusy(false);
  };

  if (result) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-5 text-center">
        <Confetti />
        {result.total % 5 === 0 && <Fireworks />}
        <Kubo mood="party" size={150} hat={hatFor(result.total)} />
        <motion.h1 initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", bounce: 0.6 }} className="text-4xl text-emerald">
          YOU'RE DONE!
        </motion.h1>
        <p className="font-head text-xl">You just made your {ordinal(result.total)} server!</p>
        {hatFor(result.total) !== hatFor(result.total - 1) && <p className="text-amber">Kubo earned a new hat.</p>}
        <Button tone="emerald" className="animate-pulse px-8 py-3 text-lg" onClick={() => onOpen(result.server)}>
          Open Server Dashboard
        </Button>
      </div>
    );
  }

  const shown = (versions ?? []).filter((v) => (snapshots || v.stable) && v.id.includes(query.trim()));
  const latest = versions?.find((v) => v.stable)?.id;
  // Group by major line: "1.21", "26.4"…
  const groups = new Map<string, McVersion[]>();
  for (const v of shown) {
    const line = /^\d+\.\d+/.exec(v.id)?.[0] ?? "Snapshots";
    groups.set(line, [...(groups.get(line) ?? []), v]);
  }

  const stageIndex = STAGES.findIndex(([s]) => s === progress.stage);

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col py-5">
      <ol className="mb-5 flex gap-2">
        {["Type", "Version", "Settings", "Install"].map((label, i) => (
          <li key={label} className="flex-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-line">
              <motion.div className="h-full bg-amethyst" initial={false} animate={{ width: i <= step ? "100%" : "0%" }} />
            </div>
            <div className={`mt-1 font-head text-xs font-semibold ${i === step ? "text-amethyst" : "text-muted"}`}>
              {i + 1}. {label}
            </div>
          </li>
        ))}
      </ol>

      <div className="min-h-0 flex-1 overflow-y-auto pr-2">
        {step === 0 && (
          <div className="space-y-6">
            {(["Modded", "Plugins"] as const).map((group) => (
              <section key={group} data-tour={group}>
                <h2 className="mb-2 text-lg">{group}</h2>
                <div className="grid grid-cols-3 gap-3">
                  {KINDS.filter((k) => k.group === group).map((k) => (
                    <motion.button key={k.kind} type="button" whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }} onClick={() => loadVersions(k.kind)} className="glass p-4 text-left hover:border-amethyst">
                      <img src={LOGOS[k.kind]} alt="" className="h-11 w-11 rounded-lg object-contain" />
                      <div className="mt-2 font-head text-base font-bold">{k.name}</div>
                      <div className="text-muted">{k.blurb}</div>
                    </motion.button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {step === 1 && (
          <div data-tour="versions">
            <div className="mb-3 flex items-center gap-3">
              <input className="field" placeholder="Search versions, e.g. 1.20" value={query} onChange={(e) => setQuery(e.target.value)} />
              <label className="flex shrink-0 items-center gap-2 text-muted">
                <input type="checkbox" className="accent-amethyst" checked={snapshots} onChange={(e) => setSnapshots(e.target.checked)} /> Snapshots
              </label>
            </div>
            {error && (
              <div className="text-coral">
                {error} <Button onClick={() => loadVersions(kind)}>Retry</Button>
              </div>
            )}
            {!versions && !error && (
              <div className="flex items-center gap-2 text-muted">
                <Spinner /> Fetching versions…
              </div>
            )}
            {[...groups].map(([line, list]) => (
              <div key={line} className="mb-3">
                <div className="mb-1 text-xs font-semibold text-muted">{line}</div>
                <div className="flex flex-wrap gap-2">
                  {list.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setMc(v.id)}
                      className={`rounded-lg border px-3 py-1.5 font-mono transition active:scale-95 ${mc === v.id ? "border-emerald bg-emerald/15 text-emerald" : "border-line bg-card hover:border-muted"}`}
                    >
                      {v.id}
                      {v.id === latest && <span className="ml-2 rounded bg-amethyst px-1.5 text-[10px] font-bold text-canvas">LATEST</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {step === 2 && <SettingsForm value={settings} onChange={setSettings} mc={mc} maxRam={maxRam} />}

        {step === 3 && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="glass p-5">
              <h2 className="text-lg">
                {settings.name} · {KINDS.find((k) => k.kind === kind)!.name} {mc}
              </h2>
              <p className="selectable mt-1 text-xs text-muted">Files go to: {target}</p>
              <label data-tour="eula" className="mt-4 flex items-start gap-2">
                <input type="checkbox" className="mt-1 accent-emerald" checked={eula} disabled={installing} onChange={(e) => setEula(e.target.checked)} />
                <span>
                  I accept the{" "}
                  <button type="button" className="text-amethyst underline" onClick={() => void openUrl("https://aka.ms/MinecraftEULA")}>
                    Minecraft End User License Agreement
                  </button>
                  .
                </span>
              </label>
            </div>
            {(installing || error) && (
              <div className="glass p-5">
                <div className="mb-3 flex items-center gap-3">
                  <Kubo mood={error ? "sweat" : "work"} size={54} />
                  <div className="flex-1">
                    <div className="font-head font-semibold">{error ? "Something went wrong" : progress.progress > 0 && progress.stage !== "install" ? `${STAGES[stageIndex]?.[1]} ${Math.round(progress.progress * 100)}%` : (STAGES[stageIndex]?.[1] ?? "Working")}</div>
                    <div className="mt-2 flex gap-1">
                      {STAGES.map(([s], i) => (
                        <div key={s} className="h-3 flex-1 overflow-hidden rounded-full bg-line">
                          <motion.div
                            className={`h-full ${error ? "bg-coral" : "bg-gradient-to-r from-amethyst to-emerald"} ${i === stageIndex && !error ? "animate-pulse" : ""}`}
                            initial={false}
                            animate={{ width: i < stageIndex ? "100%" : i === stageIndex ? `${Math.max(8, progress.progress * 100)}%` : "0%" }}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                {error && <p className="selectable text-coral">{error}</p>}
                {log.length > 0 && (
                  <div className="selectable h-40 overflow-auto rounded-lg bg-canvas p-2 font-mono text-xs text-muted">
                    {log.map((l, i) => (
                      <div key={i}>{l}</div>
                    ))}
                    <div ref={logEnd} />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex justify-between">
        <Button disabled={installing} onClick={step === 0 ? onCancel : () => (setError(""), setStep(step - 1))}>
          {step === 0 ? "Cancel" : "Back"}
        </Button>
        {step === 1 && (
          <Button tone="emerald" disabled={!mc} onClick={toSettings}>
            Continue
          </Button>
        )}
        {step === 2 && (
          <Button tone="emerald" disabled={checking || !settings.name.trim()} onClick={() => void toInstall()}>
            {checking && <Spinner />}
            Continue
          </Button>
        )}
        {step === 3 && (
          <Button tone="emerald" disabled={!eula || installing} onClick={() => void install()}>
            {installing && <Spinner />}
            {installing ? "Creating…" : error ? "Try again" : "Create Server"}
          </Button>
        )}
      </div>

      {tutorial && !installing && <Tutorial key={step} tips={TIPS[step]} onSkip={onSkipTutorial} />}
    </div>
  );
}
