/** Very first launch only: make sure every Java generation Minecraft needs is available. */
import { Check } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import { api, type JavaRuntime } from "../lib/api";
import { adoptium } from "../lib/logos";
import Kubo from "./Kubo";
import { Button, Spinner } from "./ui";

const NEEDED = [
  { major: 8, era: "Minecraft 1.8 to 1.16.5" },
  { major: 17, era: "Minecraft 1.17 to 1.20.4" },
  { major: 21, era: "Minecraft 1.20.5 to 1.21.x" },
  { major: 25, era: "Minecraft 26.1 and newer" },
];

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [found, setFound] = useState<JavaRuntime[] | null>(null);
  const [progress, setProgress] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const finish = async () => {
    await api.finishFirstRun();
    onDone();
  };

  useEffect(() => {
    api
      .detectJava()
      .then((list) => {
        // Everything already installed: never show the screen at all.
        if (NEEDED.every((n) => list.some((j) => j.major === n.major))) void finish();
        else setFound(list);
      })
      .catch((e) => {
        setError(String(e));
        setFound([]);
      });
    const un = listen<{ major: number; stage: string; progress: number }>("java-progress", ({ payload }) =>
      setProgress((p) => ({ ...p, [payload.major]: payload.stage === "extract" ? "Unpacking…" : `${Math.round(payload.progress * 100)}%` })),
    );
    return () => void un.then((f) => f());
  }, []);

  const missing = NEEDED.filter((n) => !found?.some((j) => j.major === n.major));

  const install = async () => {
    setBusy(true);
    setError("");
    try {
      for (const { major } of missing) {
        setProgress((p) => ({ ...p, [major]: "Starting…" }));
        const runtime = await api.installJava(major);
        setFound((f) => [...(f ?? []), runtime]);
      }
    } catch (e) {
      setError(String(e));
    }
    setBusy(false);
  };

  if (!found) {
    return (
      <div className="flex h-full items-center justify-center gap-3 text-muted">
        <Spinner /> Looking for Java…
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center overflow-auto p-8">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="glass w-full max-w-xl p-8">
        <div className="flex items-center gap-4">
          <Kubo mood={busy ? "work" : missing.length ? "idle" : "party"} />
          <div>
            <h1 className="text-2xl">Hi, I'm Kubo!</h1>
            <p className="text-muted">Minecraft servers run on Java. I'll set up the versions you need. You only do this once.</p>
          </div>
        </div>
        <ul className="mt-6 space-y-2">
          {NEEDED.map(({ major, era }) => {
            const ready = found.some((j) => j.major === major);
            return (
              <li key={major} className="flex items-center justify-between rounded-xl border border-line bg-raised px-4 py-3">
                <img src={adoptium} alt="" className="mr-3 h-8 w-8 rounded-lg" />
                <div className="mr-auto">
                  <div className="font-head font-semibold">Java {major}</div>
                  <div className="text-xs text-muted">{era}</div>
                </div>
                {ready ? (
                  <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="flex items-center gap-1 font-head font-semibold text-emerald">
                    <Check className="h-4 w-4" /> Ready
                  </motion.span>
                ) : (
                  <span className="font-mono text-amber">{progress[major] ?? "Missing"}</span>
                )}
              </li>
            );
          })}
        </ul>
        {error && <p className="selectable mt-4 text-coral">{error}</p>}
        {error && (
          <button type="button" className="mt-2 text-muted underline hover:text-ink" onClick={onDone}>
            Skip for now. Kyrion will download Java when a server needs it.
          </button>
        )}
        <div className="mt-6 flex items-center justify-between gap-4">
          <p className="text-xs text-muted">These are the official Eclipse Temurin downloads. They go in Kyrion's own folder, so you don't need admin rights.</p>
          {missing.length ? (
            <Button tone="emerald" disabled={busy} onClick={install}>
              {busy && <Spinner />}
              {busy ? "Installing…" : "Install missing Java"}
            </Button>
          ) : (
            <Button tone="emerald" onClick={() => void finish()}>
              Continue
            </Button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
