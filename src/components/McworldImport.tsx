/** Converts a Bedrock .mcworld into the server's Java world, showing what Chunker reports. */
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { api, type Server } from "../lib/api";
import { play } from "../lib/sound";
import Kubo from "./Kubo";
import { Button, Modal, Spinner, toast } from "./ui";

export default function McworldImport({ server, path, onClose }: { server: Server; path: string; onClose: () => void }) {
  const [message, setMessage] = useState("Starting");
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const started = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const un = listen<{ progress: number; message: string }>("install-progress", ({ payload }) => {
      if (payload.progress < 0) setLog((l) => [...l.slice(-199), payload.message]);
      else setMessage(payload.message);
    });
    if (!started.current) {
      started.current = true;
      api.importMcworld(server.id, path).then(
        () => {
          setDone(true);
          play("ok");
          toast("World imported. Start the server to explore it.");
        },
        (e) => setError(String(e)),
      );
    }
    return () => void un.then((f) => f());
  }, [server.id, path]);

  useEffect(() => {
    end.current?.scrollIntoView();
  }, [log]);

  const working = !done && !error;

  return (
    <Modal onClose={working ? undefined : onClose}>
      <div className="flex items-center gap-3">
        <Kubo mood={error ? "sweat" : done ? "cheer" : "work"} size={54} />
        <h2 className="text-lg">{error ? "The import failed" : done ? "World imported" : "Importing your world"}</h2>
      </div>
      {working && (
        <div className="mt-3 flex items-center gap-2 text-muted">
          <Spinner /> {message}
        </div>
      )}
      {done && <p className="mt-3 text-muted">The Bedrock world is now this server's world. Your old one is in the backups list.</p>}
      {error && <p className="selectable mt-3 text-coral">{error}</p>}
      {log.length > 0 && (
        <div className="selectable mt-3 h-40 overflow-auto rounded-lg bg-canvas p-2 font-mono text-xs text-muted">
          {log.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
          <div ref={end} />
        </div>
      )}
      <div className="mt-5 flex justify-end">
        <Button tone={done ? "emerald" : "ghost"} disabled={working} onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
