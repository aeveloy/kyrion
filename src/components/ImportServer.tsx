/** Adds a server folder that already exists on this PC. */
import { useEffect, useState } from "react";
import { api, type Detected, type Kind, type McVersion, type Server } from "../lib/api";
import { KINDS } from "./Wizard";
import { Button, Modal, Spinner, toastError } from "./ui";

export default function ImportServer({ folder, onClose, onDone }: { folder: string; onClose: () => void; onDone: (s: Server) => void }) {
  const [found, setFound] = useState<Detected | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("paper");
  const [versions, setVersions] = useState<McVersion[] | null>(null);
  const [mc, setMc] = useState("");
  const [gb, setGb] = useState(4);
  const [maxGb, setMaxGb] = useState(16);
  const [eula, setEula] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.detectImport(folder).then((d) => {
      setFound(d);
      setName(d.name);
      if (d.kind) setKind(d.kind);
      if (d.version) setMc(d.version);
    }, (e) => setError(String(e)));
    api.systemInfo(null).then((i) => {
      const max = Math.max(1, Math.floor(i.max_server_ram_mb / 1024));
      setMaxGb(max);
      setGb((g) => Math.min(g, max));
    }, toastError);
  }, [folder]);

  useEffect(() => {
    setVersions(null);
    let alive = true;
    api.versions(kind).then((list) => {
      if (!alive) return;
      const stable = list.filter((v) => v.stable);
      setVersions(stable);
      setMc((cur) => cur || stable[0]?.id || "");
    }, (e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [kind]);

  const options = versions && mc && !versions.some((v) => v.id === mc) ? [{ id: mc, stable: true }, ...versions] : versions;

  const add = async () => {
    setBusy(true);
    setError("");
    try {
      onDone(await api.importServer({ name, kind, mcVersion: mc, folder, ramMb: gb * 1024, eulaAccepted: eula }));
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <Modal onClose={busy ? undefined : onClose}>
      <h2 className="text-lg">Add an existing server</h2>
      <p className="selectable mt-1 truncate text-xs text-muted">{folder}</p>
      {!found && !error && (
        <div className="mt-4 flex items-center gap-2 text-muted">
          <Spinner /> Looking at the folder…
        </div>
      )}
      {found && (
        <div className="mt-4 space-y-3">
          {!found.launch_ok && <p className="text-coral">No server jar found here. Kyrion needs a server.jar, or the run.bat that the Forge or NeoForge installer makes.</p>}
          {!found.kind && found.launch_ok && <p className="text-amber">Kyrion could not tell which server type this is. Please pick it.</p>}
          <label className="block">
            <span className="text-xs text-muted">Name</span>
            <input className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="flex gap-3">
            <label className="block flex-1">
              <span className="text-xs text-muted">Server type</span>
              <select className="field mt-1" value={kind} onChange={(e) => (setMc(""), setKind(e.target.value as Kind))}>
                {KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block flex-1">
              <span className="text-xs text-muted">Minecraft version</span>
              <select className="field mt-1" value={mc} onChange={(e) => setMc(e.target.value)}>
                {!options && <option>Loading…</option>}
                {options?.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className="text-xs text-muted">Memory: {gb} GB</span>
            <input type="range" className="mt-1 w-full accent-emerald" min={1} max={maxGb} value={gb} onChange={(e) => setGb(Number(e.target.value))} />
          </label>
          {!found.eula && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 accent-emerald" checked={eula} onChange={(e) => setEula(e.target.checked)} />
              <span>I accept the Minecraft End User License Agreement (https://aka.ms/MinecraftEULA).</span>
            </label>
          )}
          <p className="text-xs text-muted">Kyrion leaves your files as they are. It only remembers where they are.</p>
        </div>
      )}
      {error && <p className="selectable mt-3 text-coral">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button tone="emerald" disabled={busy || !found?.launch_ok || !mc || !name.trim() || (!found.eula && !eula)} onClick={() => void add()}>
          {busy && <Spinner />} Add server
        </Button>
      </div>
    </Modal>
  );
}
