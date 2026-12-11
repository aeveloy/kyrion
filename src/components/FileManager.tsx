import { File, FileArchive, Folder, FolderPlus, RefreshCw, Upload } from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useState } from "react";
import { api, type Entry, type Server } from "../lib/api";
import { formatBytes } from "../lib/text";
import Empty from "./Empty";
import { Button, Modal, Spinner, confirmDialog, promptDialog, toast, toastError } from "./ui";

const EDITABLE = /\.(ya?ml|json|json5|toml|properties|txt|conf|cfg|log|md|ini|sh|bat|mcmeta)$/i;

export default function FileManager({ server }: { server: Server }) {
  const [path, setPath] = useState<string[]>([]);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [editor, setEditor] = useState<{ rel: string; text: string; saved: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState("");
  const rel = path.join("/");
  const join = (name: string) => (rel ? `${rel}/${name}` : name);

  const refresh = useCallback(() => {
    api.listDir(server.id, rel).then(setEntries, (e) => {
      toastError(e);
      setPath([]);
    });
  }, [server.id, rel]);

  useEffect(refresh, [refresh]);

  const run = async (label: string, work: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await work();
    } catch (e) {
      toastError(e);
    }
    setBusy("");
    refresh();
  };

  const upload = useCallback(
    (sources: string[]) =>
      run("Copying…", async () => {
        const clashes = await api.upload(server.id, rel, sources, false);
        if (clashes.length && (await confirmDialog({ title: "Replace existing files?", body: clashes.join(", "), confirm: "Replace", danger: true }))) {
          await api.upload(server.id, rel, sources, true);
        }
      }),
    [server.id, rel],
  );

  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "drop") {
        setDragging(false);
        void upload(payload.paths);
      } else setDragging(payload.type !== "leave");
    });
    return () => void un.then((f) => f());
  }, [upload]);

  const pick = async () => {
    const files = await open({ multiple: true });
    if (files) await upload(Array.isArray(files) ? files : [files]);
  };

  const openFile = (name: string) =>
    api.readText(server.id, join(name)).then((text) => setEditor({ rel: join(name), text, saved: text }), toastError);

  const save = async () => {
    if (!editor) return;
    try {
      await api.writeText(server.id, editor.rel, editor.text);
      setEditor({ ...editor, saved: editor.text });
      toast("Saved");
      refresh();
    } catch (e) {
      toastError(e);
    }
  };

  const closeEditor = async () => {
    if (editor && editor.text !== editor.saved && !(await confirmDialog({ title: "Discard changes?", confirm: "Discard", danger: true }))) return;
    setEditor(null);
  };

  const newFolder = async () => {
    const name = await promptDialog({ title: "New folder", confirm: "Create" });
    if (name) await run("Creating…", () => api.makeDir(server.id, rel, name));
  };

  const rename = async (entry: Entry) => {
    const name = await promptDialog({ title: `Rename ${entry.name}`, input: entry.name, confirm: "Rename" });
    if (name && name !== entry.name) await run("Renaming…", () => api.rename(server.id, join(entry.name), name));
  };

  const remove = async (entry: Entry) => {
    const body = entry.is_dir ? "The folder and everything inside it will be permanently deleted." : "This file will be permanently deleted.";
    if (await confirmDialog({ title: `Delete ${entry.name}?`, body, confirm: "Delete", danger: true })) {
      await run("Deleting…", () => api.remove(server.id, join(entry.name)));
    }
  };

  const extract = async (entry: Entry) => {
    const ok = await confirmDialog({ title: `Extract ${entry.name} here?`, body: "Files with the same name will be overwritten.", confirm: "Extract" });
    if (ok) await run("Extracting…", () => api.extract(server.id, join(entry.name)));
  };

  return (
    <div className={`glass flex h-full flex-col ${dragging ? "!border-emerald" : ""}`}>
      <div className="flex items-center gap-2 border-b border-line p-2">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 font-mono text-xs">
          <button type="button" className="rounded px-2 py-1 hover:bg-raised" onClick={() => setPath([])}>
            {server.name}
          </button>
          {path.map((part, i) => (
            <span key={i} className="flex items-center gap-1">
              <span className="text-muted">/</span>
              <button type="button" className="rounded px-2 py-1 hover:bg-raised" onClick={() => setPath(path.slice(0, i + 1))}>
                {part}
              </button>
            </span>
          ))}
        </nav>
        {busy && (
          <span className="flex items-center gap-2 text-muted">
            <Spinner /> {busy}
          </span>
        )}
        <Button className="!py-1 text-xs" onClick={() => void newFolder()}>
          <FolderPlus className="h-3.5 w-3.5" /> New folder
        </Button>
        <Button className="!py-1 text-xs" onClick={refresh}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
        <Button tone="amethyst" className="!py-1 text-xs" onClick={() => void pick()}>
          <Upload className="h-3.5 w-3.5" /> Upload
        </Button>
      </div>
      <ul className="min-h-0 flex-1 overflow-auto p-1">
        {entries?.length === 0 && <li><Empty title="Empty folder">Drop files here or press Upload.</Empty></li>}
        {entries?.map((entry) => {
          const zip = entry.name.toLowerCase().endsWith(".zip");
          const editable = EDITABLE.test(entry.name);
          return (
            <li key={entry.name} className="group flex items-center gap-2 rounded-lg px-2 hover:bg-raised">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
                onClick={() => (entry.is_dir ? setPath([...path, entry.name]) : editable && void openFile(entry.name))}
              >
                {entry.is_dir ? (
                  <Folder className="h-4 w-4 shrink-0 text-amber" />
                ) : zip ? (
                  <FileArchive className="h-4 w-4 shrink-0 text-amethyst" />
                ) : (
                  <File className="h-4 w-4 shrink-0 text-muted" />
                )}
                <span className="truncate">{entry.name}</span>
              </button>
              <span className="w-20 text-right font-mono text-xs text-muted">{entry.is_dir ? "" : formatBytes(entry.size)}</span>
              <span className="w-24 text-right text-xs text-muted">{new Date(entry.modified * 1000).toLocaleDateString()}</span>
              <span className="flex w-56 justify-end gap-1 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                {zip && (
                  <button type="button" className="rounded px-2 text-xs text-emerald hover:bg-line" onClick={() => void extract(entry)}>
                    Extract Here
                  </button>
                )}
                {editable && !entry.is_dir && (
                  <button type="button" className="rounded px-2 text-xs hover:bg-line" onClick={() => void openFile(entry.name)}>
                    Edit
                  </button>
                )}
                <button type="button" className="rounded px-2 text-xs hover:bg-line" onClick={() => void rename(entry)}>
                  Rename
                </button>
                <button type="button" className="rounded px-2 text-xs text-coral hover:bg-line" onClick={() => void remove(entry)}>
                  Delete
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      {editor && (
        <Modal wide onClose={() => void closeEditor()}>
          <h3 className="mb-2 font-mono text-sm">
            {editor.rel}
            {editor.text !== editor.saved && <span className="ml-2 text-amber">● unsaved</span>}
          </h3>
          <textarea
            autoFocus
            spellCheck={false}
            className="field h-[60vh] resize-none whitespace-pre font-mono text-xs"
            value={editor.text}
            onChange={(e) => setEditor({ ...editor, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === "s") {
                e.preventDefault();
                void save();
              }
            }}
          />
          <div className="mt-3 flex justify-end gap-2">
            <Button onClick={() => void closeEditor()}>Close</Button>
            <Button tone="emerald" disabled={editor.text === editor.saved} onClick={() => void save()}>
              Save (Ctrl+S)
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
