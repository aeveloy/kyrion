import { Command as CommandIcon, FolderInput, Plus, Volume2, VolumeX, X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { api, type AppConfig, type Phase, type Server, type Stats } from "./lib/api";
import Backups from "./components/Backups";
import CommandPalette, { type Command } from "./components/CommandPalette";
import FileManager from "./components/FileManager";
import Header from "./components/Header";
import HomeTab, { type Line } from "./components/HomeTab";
import ImportServer from "./components/ImportServer";
import Kubo, { hatFor, type Mood } from "./components/Kubo";
import ModInstaller from "./components/ModInstaller";
import Onboarding from "./components/Onboarding";
import Players from "./components/Players";
import PortGate from "./components/PortGate";
import SettingsTab from "./components/SettingsTab";
import Wizard from "./components/Wizard";
import { LOGOS } from "./lib/logos";
import { play, setSound, soundOn } from "./lib/sound";
import { isExplosion } from "./lib/text";
import { accentOf, loadThemes, saveThemes } from "./lib/themes";
import { Button, Modal, Overlays, Spinner, confirmDialog, toast, toastError } from "./components/ui";

const TABS = ["Home", "File Explorer", "Game Settings", "Players & Backups"] as const;
type Tab = (typeof TABS)[number];
type Create = { folder: string; port: number | null } | null;

function SubTabs({ options, value, onChange }: { options: string[]; value: number; onChange: (i: number) => void }) {
  return (
    <div className="mb-3 flex gap-1">
      {options.map((o, i) => (
        <button key={o} type="button" onClick={() => onChange(i)} className={`rounded-lg px-3 py-1.5 font-head text-xs font-semibold ${i === value ? "bg-amethyst text-canvas" : "bg-card text-muted"}`}>
          {o}
        </button>
      ))}
    </div>
  );
}

function Dashboard() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [create, setCreate] = useState<Create>(null);
  const [tab, setTab] = useState<Tab>("Home");
  const [sub, setSub] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [players, setPlayers] = useState<string[]>([]);
  const [lines, setLines] = useState<Record<string, Line[]>>({});
  const [stats, setStats] = useState<Stats | null>(null);
  const [ramHistory, setRamHistory] = useState<number[]>([]);
  const [pcRam, setPcRam] = useState(0);
  const [meta, setMeta] = useState({ maxPlayers: "20", port: "25565" });
  const [keepAwake, setKeepAwake] = useState(localStorage.getItem("keepAwake") === "1");
  const [busy, setBusy] = useState(false);
  const [party, setParty] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [closing, setClosing] = useState(false);
  const [powerBusy, setPowerBusy] = useState(false);
  const [importFolder, setImportFolder] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [themes, setThemes] = useState(loadThemes);
  const [react, setReact] = useState<"shock" | "cheer" | null>(null);
  const [sound, setSoundState] = useState(soundOn);
  const [unreachable, setUnreachable] = useState<number | null>(null);
  const reactTimer = useRef<number | undefined>(undefined);
  const intentional = useRef(false);
  const crashes = useRef<number[]>([]);
  const autoStarted = useRef(false);
  const prevPlayers = useRef(0);
  const doneToday = useRef(new Set<string>());
  const latest = useRef<{ config: AppConfig | null; activeId: string | null; phase: Phase | null; start: (s: Server) => Promise<void>; restart: (s: Server) => Promise<void> } | null>(null);
  const counter = useRef(0);
  const pending = useRef<Line[]>([]);
  const pendingId = useRef<string | null>(null);
  const offlineWaiters = useRef<(() => void)[]>([]);

  const reload = useCallback(async () => {
    const next = await api.config();
    setConfig(next);
    setSelected((s) => (next.servers.some((x) => x.id === s) ? s : (next.servers[0]?.id ?? null)));
  }, []);

  const trigger = useCallback((what: "shock" | "cheer") => {
    setReact(what);
    window.clearTimeout(reactTimer.current);
    reactTimer.current = window.setTimeout(() => setReact(null), 3500);
  }, []);

  const flush = useCallback(() => {
    const id = pendingId.current;
    if (!id || !pending.current.length) return;
    const batch = pending.current;
    pending.current = [];
    setLines((all) => ({ ...all, [id]: [...(all[id] ?? []), ...batch].slice(-2000) }));
  }, []);

  useEffect(() => {
    reload().catch(toastError);
    const subs = [
      listen<{ id: string; line: string }>("console", ({ payload }) => {
        pendingId.current = payload.id;
        pending.current.push({ n: counter.current++, text: payload.line });
        if (isExplosion(payload.line)) trigger("shock");
      }),
      listen<{ id: string; phase: Phase | null; exit_code: number | null }>("server-state", ({ payload }) => {
        setPhase(payload.phase);
        setActiveId(payload.phase ? payload.id : null);
        if (payload.phase === "starting") {
          intentional.current = false;
          setUnreachable(null);
          setLines((all) => ({ ...all, [payload.id]: [] }));
          setRamHistory([]);
        }
        if (payload.phase === "running") play("ok");
        if (!payload.phase) {
          setStats(null);
          prevPlayers.current = 0;
          if (payload.exit_code) toastError(`The server stopped with exit code ${payload.exit_code}. Check the console.`);
          if (payload.exit_code && !intentional.current && latest.current?.config?.servers.find((x) => x.id === payload.id)?.auto_restart) restartAfterCrash(payload.id);
          offlineWaiters.current.splice(0).forEach((resolve) => resolve());
        }
      }),
      listen<{ players: string[] }>("players", ({ payload }) => {
        if (payload.players.length > prevPlayers.current) {
          trigger("cheer");
          play("join");
        }
        prevPlayers.current = payload.players.length;
        setPlayers(payload.players);
      }),
      listen("close-blocked", () => setClosing(true)),
    ];
    // Gives up after 3 crashes in 10 minutes, so a broken server does not loop forever.
    const restartAfterCrash = (id: string) => {
      const now = Date.now();
      crashes.current = [...crashes.current.filter((t) => now - t < 600_000), now];
      if (crashes.current.length > 3) {
        toastError("The server crashed 3 times in 10 minutes. Auto-restart is paused.");
        return;
      }
      toast("The server crashed. Starting it again in 5 seconds.");
      setTimeout(() => {
        const l = latest.current;
        const s = l?.config?.servers.find((x) => x.id === id);
        if (l && s && !l.activeId) void l.start(s);
      }, 5000);
    };
    // Restore the view if the webview reloaded while a server was running.
    api.status().then((s) => {
      if (!s.id) return;
      setActiveId(s.id);
      setSelected(s.id);
      setPhase(s.phase);
      setPlayers(s.players);
      prevPlayers.current = s.players.length;
      setLines((all) => ({ ...all, [s.id!]: s.lines.map((text) => ({ n: counter.current++, text })) }));
    }, toastError);
    // Batching keeps a chatty server from re-rendering the console hundreds of times a second.
    const timer = setInterval(flush, 150);
    return () => {
      clearInterval(timer);
      subs.forEach((s) => void s.then((off) => off()));
    };
  }, []);

  const server = config?.servers.find((s) => s.id === selected) ?? null;
  const here: Phase | null = server && server.id === activeId ? phase : null;

  useEffect(() => {
    if (!selected) return;
    api.readProps(selected).then((p) => setMeta({ maxPlayers: p["max-players"] ?? "20", port: p["server-port"] ?? "25565" }), () => {});
  }, [selected, tab, phase]);

  useEffect(() => {
    if (!activeId) return;
    const poll = () => {
      api.stats(activeId).then((s) => {
        setStats(s);
        setRamHistory((h) => [...h, s.ram_used_mb ?? 0].slice(-40));
      }, () => {});
      api.systemInfo(null).then((i) => setPcRam(i.used_ram_mb / i.total_ram_mb), () => {});
    };
    const timer = setInterval(poll, 3000);
    return () => clearInterval(timer);
  }, [activeId]);

  useEffect(() => {
    localStorage.setItem("keepAwake", keepAwake ? "1" : "0");
    api.keepAwake(keepAwake && !!activeId).catch(toastError);
  }, [keepAwake, activeId]);

  // Start the flagged server once, when Kyrion opens.
  useEffect(() => {
    if (!config || autoStarted.current) return;
    autoStarted.current = true;
    const s = config.servers.find((x) => x.auto_start);
    if (s) {
      setSelected(s.id);
      void latest.current?.start(s);
    }
  }, [config]);

  // Quietly check from the outside a bit after the server is up. Only speaks up when the port is closed.
  useEffect(() => {
    if (!activeId || phase !== "running") return;
    let alive = true;
    const timer = window.setTimeout(() => {
      api
        .readProps(activeId)
        .then((p) => api.checkPort(Number(p["server-port"] || 25565)).then((r) => alive && r.status === "closed" && setUnreachable(Number(p["server-port"] || 25565))))
        .catch(() => {});
    }, 20_000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [activeId, phase]);

  // Daily restart with a one-minute warning in chat.
  useEffect(() => {
    const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const tick = () => {
      const l = latest.current;
      const s = l?.config?.servers.find((x) => x.id === l.activeId);
      if (!l || !s?.daily_restart || l.phase !== "running") return;
      const now = new Date();
      const warn = `warn-${now.toDateString()}-${s.id}`;
      const run = `run-${now.toDateString()}-${s.id}`;
      if (hhmm(new Date(now.getTime() + 60_000)) === s.daily_restart && !doneToday.current.has(warn)) {
        doneToday.current.add(warn);
        api.command(s.id, "say The server restarts in 1 minute").catch(() => {});
      }
      if (hhmm(now) === s.daily_restart && !doneToday.current.has(run)) {
        doneToday.current.add(run);
        toast("Daily restart");
        void l.restart(s);
      }
    };
    const timer = setInterval(tick, 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    const click = (e: MouseEvent) => {
      const button = (e.target as Element).closest?.("button");
      if (button && !button.getAttribute("aria-label")?.startsWith("Kubo")) play("click");
    };
    window.addEventListener("keydown", key);
    document.addEventListener("click", click);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("click", click);
    };
  }, []);

  const waitOffline = () => new Promise<void>((resolve) => offlineWaiters.current.push(resolve));

  const stopAndWait = async (id: string) => {
    intentional.current = true;
    const gone = waitOffline();
    await api.stop(id);
    await gone;
  };

  const power = async (work: () => Promise<void>) => {
    if (powerBusy) return;
    setPowerBusy(true);
    try {
      await work();
    } catch (e) {
      toastError(e);
    }
    setPowerBusy(false);
  };

  const start = (target: Server) =>
    power(async () => {
      const status = await api.status();
      if (status.id === target.id) return;
      if (status.id) {
        const other = config!.servers.find((s) => s.id === status.id)?.name ?? "the other server";
        if (!(await confirmDialog({ title: `Stop ${other} and start ${target.name}?`, body: "Only one server runs at a time. Players on the running one will be disconnected.", confirm: "Switch" }))) return;
        await stopAndWait(status.id);
      }
      if (!localStorage.getItem("firewallHint")) {
        localStorage.setItem("firewallHint", "1");
        toast("If Windows Firewall asks about Java, choose Allow so friends can join.");
      }
      await api.start(target.id);
    });

  const restart = (target: Server) =>
    power(async () => {
      await stopAndWait(target.id);
      await api.start(target.id);
    });

  const kill = async (id: string) => {
    const ok = await confirmDialog({ title: "Force-kill the server?", body: "Unsaved world changes are lost and the world can be corrupted. Use only if Stop does nothing.", confirm: "Force-kill", danger: true });
    if (ok) {
      intentional.current = true;
      api.kill(id).catch(toastError);
    }
  };

  const importExisting = async () => {
    const folder = await open({ directory: true, title: "Choose your existing server folder" });
    if (typeof folder === "string") setImportFolder(folder);
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSoundState(next);
    play("ok");
  };

  const recheckPort = async () => {
    if (!unreachable) return;
    const r = await api.checkPort(unreachable).catch(() => null);
    if (r?.status === "open") {
      setUnreachable(null);
      toast("The port is open now. Friends can join.");
    } else if (r?.status === "closed") toast("Still closed. Check the port forwarding rule on your router.");
    else toast("The port-check service did not answer. Try again in a minute.");
  };

  const newServer = async () => {
    const folder = await open({ directory: true, title: "Choose where the server files will live" });
    if (typeof folder === "string") setCreate({ folder, port: null });
  };

  const quit = async () => {
    try {
      const status = await api.status();
      if (status.id) await stopAndWait(status.id);
      await getCurrentWindow().destroy();
    } catch (e) {
      toastError(e);
    }
  };

  latest.current = { config, activeId, phase, start, restart };

  if (!config) return null;

  const accent = accentOf(themes, server?.id);
  const setTheme = (id: string) => {
    if (!server) return;
    const next = { ...themes, [server.id]: id };
    setThemes(next);
    saveThemes(next);
  };

  const hot = (stats?.tps != null && stats.tps < 18) || (!!activeId && pcRam > 0.85);
  const mood: Mood = party ? "party" : busy || installing ? "work" : react ?? (hot ? "sweat" : activeId ? "online" : "sleep");
  const tutorial = !config.tutorial_done && config.total_servers_created === 0;
  const showCreate = create !== null || !server;

  const commands: Command[] = [
    ...(server && !showCreate
      ? [
          here === null
            ? { id: "start", label: `Start ${server.name}`, run: () => void start(server) }
            : {
                id: "stop",
                label: `Stop ${server.name}`,
                run: () => {
                  intentional.current = true;
                  api.stop(server.id).catch(toastError);
                },
              },
          ...(here === "running" ? [{ id: "restart", label: `Restart ${server.name}`, run: () => void restart(server) }] : []),
          {
            id: "backup",
            label: "Create backup now",
            hint: "Players & Backups",
            run: () => {
              setTab("Players & Backups");
              setSub(1);
              api.createBackup(server.id).then(() => (toast("Backup created"), play("ok")), toastError);
            },
          },
          {
            id: "address",
            label: "Copy server address",
            run: () => void api.publicIp().then((ip) => navigator.clipboard.writeText(`${ip}:${meta.port}`)).then(() => toast("Address copied"), toastError),
          },
          ...TABS.map((t) => ({
            id: `tab-${t}`,
            label: `Open ${t}`,
            run: () => {
              setTab(t);
              setSub(0);
            },
          })),
        ]
      : []),
    ...(installing
      ? []
      : [
          ...config.servers.map((s) => ({ id: `sw-${s.id}`, label: `Switch to ${s.name}`, hint: `${s.kind} ${s.mc_version}`, run: () => (setSelected(s.id), setCreate(null)) })),
          { id: "new", label: "Create new server", run: () => void newServer() },
        ]),
    { id: "import", label: "Add existing server", run: () => void importExisting() },
    { id: "keep", label: keepAwake ? "Stop keeping the PC awake" : "Keep the PC awake", run: () => setKeepAwake(!keepAwake) },
    { id: "sound", label: sound ? "Turn sounds off" : "Turn sounds on", run: toggleSound },
  ];

  return (
    <div className="flex h-full" style={{ "--accent": accent } as CSSProperties}>
      <aside className="flex w-[84px] shrink-0 flex-col items-center gap-2 border-r border-line bg-card py-3">
        <nav aria-label="Servers" className="flex min-h-0 w-full flex-1 flex-col items-center gap-2 overflow-y-auto">
          {config.servers.map((s) => (
            <motion.button
              key={s.id}
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              title={`${s.name} (${s.kind} ${s.mc_version})`}
              disabled={installing}
              onClick={() => {
                setSelected(s.id);
                setCreate(null);
              }}
              style={!showCreate && s.id === selected ? { borderColor: accentOf(themes, s.id) } : undefined}
              className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-card border border-line text-xl transition-colors ${!showCreate && s.id === selected ? "bg-raised" : "bg-canvas"}`}
            >
              <img src={LOGOS[s.kind]} alt={s.name} className="h-8 w-8 rounded-md object-contain" />
              {s.id === activeId && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-card bg-emerald" />}
            </motion.button>
          ))}
          <motion.button type="button" whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.92 }} aria-label="Create New Server" title="Create New Server" disabled={installing} onClick={() => void newServer()} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-card border border-dashed border-amethyst text-2xl text-amethyst">
            <Plus className="h-6 w-6" />
          </motion.button>
          <motion.button type="button" whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.92 }} aria-label="Add existing server" title="Add existing server" disabled={installing} onClick={() => void importExisting()} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-card border border-line text-muted hover:text-ink">
            <FolderInput className="h-5 w-5" />
          </motion.button>
        </nav>
        <div className="text-center font-mono text-[10px] text-muted" title="Servers ever created">
          {config.total_servers_created} made
        </div>
        <div className="flex gap-1">
          <button type="button" aria-label={sound ? "Turn sounds off" : "Turn sounds on"} title={sound ? "Sounds on" : "Sounds off"} onClick={toggleSound} className="rounded-lg p-1.5 text-muted hover:text-ink">
            {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button type="button" aria-label="Command palette" title="Command palette (Ctrl+K)" onClick={() => setPalette(true)} className="rounded-lg p-1.5 text-muted hover:text-ink">
            <CommandIcon className="h-4 w-4" />
          </button>
        </div>
        <Kubo mood={mood} size={64} hat={hatFor(config.total_servers_created)} />
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {showCreate ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-6">
            {create === null ? (
              <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                <Kubo mood="idle" size={140} />
                <h1 className="text-3xl">Make your first server</h1>
                <p className="max-w-md text-muted">Choose a folder and check your port. Then pick your settings.</p>
                <div className="flex gap-3">
                  <Button tone="emerald" className="px-8 py-3 text-lg" onClick={() => void newServer()}>
                    Create New Server
                  </Button>
                  <Button className="px-6 py-3 text-lg" onClick={() => void importExisting()}>
                    I already have one
                  </Button>
                </div>
              </div>
            ) : create.port === null ? (
              <PortGate key={create.folder} folder={create.folder} onCancel={() => setCreate(null)} onPass={(port) => setCreate({ ...create, port })} />
            ) : (
              <Wizard
                folder={create.folder}
                port={create.port}
                tutorial={tutorial}
                onSkipTutorial={() => void api.finishTutorial().then(reload).catch(toastError)}
                onCancel={() => setCreate(null)}
                onBusy={setInstalling}
                onCreated={() => {
                  setParty(true);
                  setTimeout(() => setParty(false), 8000);
                  // The new server shows in the rail; the celebration stays until the user moves on.
                  void api.finishTutorial().then(api.config).then(setConfig).catch(toastError);
                }}
                onOpen={(s) => {
                  setSelected(s.id);
                  setTab("Home");
                  setCreate(null);
                }}
              />
            )}
          </div>
        ) : (
          <>
            <Header
              server={server}
              phase={here}
              players={here ? players.length : 0}
              maxPlayers={meta.maxPlayers}
              port={meta.port}
              keepAwake={keepAwake}
              onKeepAwake={setKeepAwake}
              onStart={() => void start(server)}
              onStop={() => {
                intentional.current = true;
                api.stop(server.id).catch(toastError);
              }}
              onRestart={() => void restart(server)}
              onKill={() => void kill(server.id)}
            />
            {unreachable && here === "running" && (
              <div className="flex items-center justify-between gap-3 border-b border-coral/40 bg-coral/10 px-5 py-2 text-coral">
                <span>Friends can't reach this server yet. Port {unreachable} looks closed, so check the port forwarding on your router.</span>
                <span className="flex items-center gap-2">
                  <Button className="!py-1 text-xs" onClick={() => void recheckPort()}>
                    Check again
                  </Button>
                  <button type="button" aria-label="Dismiss" onClick={() => setUnreachable(null)}>
                    <X className="h-4 w-4" />
                  </button>
                </span>
              </div>
            )}
            <div className="flex gap-1 border-b border-line px-5" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={t === tab}
                  onClick={() => {
                    setTab(t);
                    setSub(0);
                  }}
                  className={`relative px-4 py-2.5 font-head font-semibold ${t === tab ? "text-ink" : "text-muted hover:text-ink"}`}
                >
                  {t}
                  {t === tab && <motion.span layoutId="tab-line" className="absolute inset-x-2 bottom-0 h-0.5 rounded bg-[var(--accent)]" />}
                </button>
              ))}
            </div>
            <div key={server.id} className="flex min-h-0 flex-1 flex-col p-4">
              {tab === "File Explorer" && <SubTabs options={["File Manager", folderLabel(server)]} value={sub} onChange={setSub} />}
              {tab === "Players & Backups" && <SubTabs options={["Player Manager", "World Backups"]} value={sub} onChange={setSub} />}
              <div className="min-h-0 flex-1">
                {tab === "Home" && <HomeTab server={server} phase={here} lines={lines[server.id] ?? []} stats={here ? stats : null} ramHistory={here ? ramHistory : []} port={meta.port} />}
                {tab === "File Explorer" && (sub === 0 ? <FileManager server={server} /> : <ModInstaller server={server} onBusy={setBusy} />)}
                {tab === "Game Settings" && (
                  <SettingsTab server={server} phase={here} theme={themes[server.id] ?? "overworld"} onTheme={setTheme} onSaved={() => void reload()} onRemove={() => void api.removeServer(server.id).then(reload).catch(toastError)} />
                )}
                {tab === "Players & Backups" &&
                  (sub === 0 ? <Players server={server} phase={here} online={here ? players : []} /> : <Backups server={server} phase={here} onBusy={setBusy} onSaved={() => void reload()} />)}
              </div>
            </div>
          </>
        )}
      </main>

      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      {importFolder && (
        <ImportServer
          folder={importFolder}
          onClose={() => setImportFolder(null)}
          onDone={(s) => {
            setImportFolder(null);
            void reload().then(() => {
              setSelected(s.id);
              setCreate(null);
              setTab("Home");
              toast(`${s.name} added`);
            });
          }}
        />
      )}
      {closing && (
        <Modal onClose={() => setClosing(false)}>
          <h2 className="text-lg">A server is still running</h2>
          <p className="mt-2 text-muted">Closing now could corrupt your world. Kyrion will stop the server safely and then quit.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setClosing(false)}>Keep running</Button>
            <QuitButton onQuit={quit} />
          </div>
        </Modal>
      )}
    </div>
  );
}

const folderLabel = (s: Server) => (["fabric", "forge", "neoforge"].includes(s.kind) ? "Mod Installer" : "Plugin Installer");

function QuitButton({ onQuit }: { onQuit: () => Promise<void> }) {
  const [stopping, setStopping] = useState(false);
  return (
    <Button
      tone="coral"
      disabled={stopping}
      onClick={() => {
        setStopping(true);
        void onQuit().finally(() => setStopping(false));
      }}
    >
      {stopping && <Spinner />} Stop server and quit
    </Button>
  );
}

export default function App() {
  const [firstRun, setFirstRun] = useState<boolean | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config().then((c) => setFirstRun(!c.first_run_completed), (e) => setError(String(e)));
  }, []);

  return (
    <>
      {error && <div className="p-8 text-coral">{error}</div>}
      {firstRun === true && <Onboarding onDone={() => setFirstRun(false)} />}
      {firstRun === false && <Dashboard />}
      <Overlays />
    </>
  );
}
