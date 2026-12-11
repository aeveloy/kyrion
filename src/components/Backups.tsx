import { open } from "@tauri-apps/plugin-dialog";
import { Archive, FileUp, Package, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type Backup, type Phase, type Server } from "../lib/api";
import { formatBytes } from "../lib/text";
import { play } from "../lib/sound";
import Empty from "./Empty";
import McworldImport from "./McworldImport";
import { Button, Spinner, confirmDialog, toast, toastError } from "./ui";

export default function Backups({ server, phase, onBusy, onSaved }: { server: Server; phase: Phase | null; onBusy: (b: boolean) => void; onSaved: () => void }) {
  const [list, setList] = useState<Backup[] | null>(null);
  const [busy, setBusy] = useState("");
  const [mcworld, setMcworld] = useState<string | null>(null);

  const refresh = useCallback(() => void api.backups(server.id).then(setList, toastError), [server.id]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => clearInterval(timer);
  }, [refresh]);

  const run = async (label: string, work: () => Promise<unknown>, done: string) => {
    setBusy(label);
    onBusy(true);
    try {
      await work();
      toast(done);
      play("ok");
    } catch (e) {
      toastError(e);
    }
    setBusy("");
    onBusy(false);
    refresh();
  };

  const restore = async (name: string) => {
    const ok = await confirmDialog({
      title: "Restore this backup?",
      body: `The current world is replaced by ${name}. Anything built since then is lost. Create a backup first if unsure.`,
      confirm: "Restore",
      danger: true,
    });
    if (ok) await run("Restoring…", () => api.restoreBackup(server.id, name), "World restored");
  };

  const importBedrock = async () => {
    const file = await open({ title: "Choose a Bedrock world", filters: [{ name: "Bedrock world", extensions: ["mcworld"] }] });
    if (typeof file !== "string") return;
    const ok = await confirmDialog({
      title: "Import this Bedrock world?",
      body: "Kyrion converts it to a Java world and replaces this server's current world. A backup of the current one is made first. Some Bedrock-only blocks, items and mobs are changed or lost. The first time, Kyrion downloads the Chunker converter (30 MB).",
      confirm: "Convert and import",
    });
    if (ok) setMcworld(file);
  };

  const remove = async (name: string) => {
    if (await confirmDialog({ title: "Delete backup?", body: `${name} will be permanently deleted.`, confirm: "Delete", danger: true })) {
      await run("Deleting…", () => api.deleteBackup(server.id, name), "Backup deleted");
    }
  };

  return (
    <div className="glass flex h-full flex-col p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button tone="emerald" disabled={!!busy || phase === "starting" || phase === "stopping"} onClick={() => void run("Backing up…", () => api.createBackup(server.id), "Backup created")}>
          <Archive className="h-4 w-4" /> Create Backup Now
        </Button>
        <Button disabled={!!busy || !!phase} title={phase ? "Stop the server first" : "Convert a Bedrock .mcworld into this server's world"} onClick={() => void importBedrock()}>
          <FileUp className="h-4 w-4" /> Import .mcworld
        </Button>
        {busy && (
          <span className="flex items-center gap-2 text-muted">
            <Spinner /> {busy}
          </span>
        )}
        <label className="ml-auto flex items-center gap-2 text-muted">
          Auto-Backup while running
          <select
            className="field !w-40"
            value={server.auto_backup_minutes}
            onChange={(e) => api.setAutoBackup(server.id, Number(e.target.value)).then(onSaved, toastError)}
          >
            <option value={0}>Off</option>
            <option value={15}>Every 15 min</option>
            <option value={30}>Every 30 min</option>
            <option value={60}>Every hour</option>
            <option value={180}>Every 3 hours</option>
          </select>
        </label>
      </div>
      <p className="mb-2 text-xs text-muted">Saved in the server's backups folder. Only the newest 20 automatic backups are kept.</p>
      <ul className="min-h-0 flex-1 space-y-2 overflow-auto">
        {list?.length === 0 && <li>
            <Empty mood="sleep" title="No backups yet">Press Create Backup Now. Kubo sleeps better when your world is safe.</Empty>
          </li>}
        {list?.map((b) => (
          <li key={b.name} className="flex items-center gap-3 rounded-xl bg-raised p-3">
            <Package className="h-4 w-4 text-amethyst" />
            <span className="flex-1 truncate font-mono text-xs">{b.name}</span>
            <span className="font-mono text-xs text-muted">{formatBytes(b.size)}</span>
            <Button className="!py-1 text-xs" disabled={!!phase || !!busy} title={phase ? "Stop the server first" : undefined} onClick={() => void restore(b.name)}>
              <RotateCcw className="h-3.5 w-3.5" /> Restore Backup
            </Button>
            <Button className="!py-1 text-xs text-coral" disabled={!!busy} onClick={() => void remove(b.name)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
          </li>
        ))}
      </ul>
      {mcworld && (
        <McworldImport
          server={server}
          path={mcworld}
          onClose={() => {
            setMcworld(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
