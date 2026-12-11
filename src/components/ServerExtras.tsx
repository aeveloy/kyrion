/** Game Settings extras: automation, theme and Minecraft version. */
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { api, type McVersion, type Phase, type Server } from "../lib/api";
import { THEMES } from "../lib/themes";
import { versionAtLeast } from "../lib/text";
import { Button, Modal, Spinner, Toggle, toast, toastError } from "./ui";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="glass mt-4 p-4">
      <h3 className="mb-3 text-base">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <div>
        <div className="font-semibold">{label}</div>
        {hint && <div className="text-xs text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

function VersionSwitch({ server, onDone, onClose }: { server: Server; onDone: () => void; onClose: () => void }) {
  const [versions, setVersions] = useState<McVersion[] | null>(null);
  const [target, setTarget] = useState(server.mc_version);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.versions(server.kind).then((v) => setVersions(v.filter((x) => x.stable || x.id === server.mc_version)), (e) => setError(String(e)));
    const un = listen<{ message: string }>("install-progress", ({ payload }) => payload.message && setMessage(payload.message));
    return () => void un.then((f) => f());
  }, [server.kind, server.mc_version]);

  const same = target === server.mc_version;
  const older = !same && !versionAtLeast(target, server.mc_version);

  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await api.upgradeServer(server.id, target);
      toast(`Now on ${target}. Your old world is in the backup if anything looks wrong.`);
      onDone();
      onClose();
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };

  return (
    <Modal onClose={busy ? undefined : onClose}>
      <h2 className="text-lg">Change Minecraft version</h2>
      <p className="mt-1 text-muted">Now on {server.mc_version}. Kyrion backs up your world first.</p>
      {!versions && !error && (
        <div className="mt-3 flex items-center gap-2 text-muted">
          <Spinner /> Fetching versions…
        </div>
      )}
      {versions && (
        <select aria-label="New version" className="field mt-3" value={target} disabled={busy} onChange={(e) => setTarget(e.target.value)}>
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.id}
              {v.id === server.mc_version ? " (current)" : ""}
            </option>
          ))}
        </select>
      )}
      {!same && (
        <p className={`mt-3 rounded-xl border px-3 py-2 ${older ? "border-coral text-coral" : "border-amber text-amber"}`}>
          {older
            ? "Going back can break a world that was opened in a newer version. If it breaks, restore the backup."
            : "Mods and plugins made for the old version may stop loading. Players need the new version too."}
        </p>
      )}
      {busy && (
        <div className="mt-3 flex items-center gap-2 text-muted">
          <Spinner /> {message || "Working…"}
        </div>
      )}
      {error && <p className="selectable mt-3 text-coral">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button tone="amethyst" disabled={busy || same || !versions} onClick={() => void go()}>
          Back up and switch
        </Button>
      </div>
    </Modal>
  );
}

export default function ServerExtras({ server, phase, theme, onTheme, onSaved }: { server: Server; phase: Phase | null; theme: string; onTheme: (id: string) => void; onSaved: () => void }) {
  const [switching, setSwitching] = useState(false);
  const save = (autoRestart: boolean, autoStart: boolean, daily: string) => api.setSchedule(server.id, autoRestart, autoStart, daily).then(onSaved, toastError);
  const dailyOn = server.daily_restart !== "";

  return (
    <>
      <Card title="Automation">
        <Row label="Restart after a crash" hint="Kyrion starts the server again if it stops by itself. It gives up after 3 crashes in 10 minutes.">
          <Toggle label="Restart after a crash" on={server.auto_restart} onChange={(v) => void save(v, server.auto_start, server.daily_restart)} />
        </Row>
        <Row label="Start when Kyrion opens" hint="Only one server runs at a time, so use this on your main one.">
          <Toggle label="Start when Kyrion opens" on={server.auto_start} onChange={(v) => void save(server.auto_restart, v, server.daily_restart)} />
        </Row>
        <Row label="Restart every day" hint="Players get a one-minute warning in chat.">
          <span className="flex items-center gap-3">
            {dailyOn && <input type="time" aria-label="Daily restart time" className="field !w-32" value={server.daily_restart} onChange={(e) => e.target.value && void save(server.auto_restart, server.auto_start, e.target.value)} />}
            <Toggle label="Restart every day" on={dailyOn} onChange={(v) => void save(server.auto_restart, server.auto_start, v ? "04:00" : "")} />
          </span>
        </Row>
        <p className="mt-2 text-xs text-muted">These only work while Kyrion is open and your PC is awake.</p>
      </Card>

      <Card title="Theme">
        <div className="flex flex-wrap gap-2">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === theme}
              onClick={() => onTheme(t.id)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 font-semibold ${t.id === theme ? "bg-raised" : "border-line bg-canvas text-muted hover:text-ink"}`}
              style={t.id === theme ? { borderColor: t.color } : undefined}
            >
              <span className="h-4 w-4 rounded-full" style={{ background: t.color }} />
              {t.name}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">The color shows on this server's icon, header and tabs.</p>
      </Card>

      <Card title="Minecraft version">
        <Row label={`Running ${server.mc_version}`} hint="Upgrade or go back. A backup is made first.">
          <Button disabled={!!phase} title={phase ? "Stop the server first" : undefined} onClick={() => setSwitching(true)}>
            Change version
          </Button>
        </Row>
      </Card>
      {switching && <VersionSwitch server={server} onDone={onSaved} onClose={() => setSwitching(false)} />}
    </>
  );
}
