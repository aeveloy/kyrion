import { Download } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import type { Server } from "../lib/api";
import { modrinth } from "../lib/logos";
import { folderFor, install, parseLink, search, type Hit } from "../lib/modrinth";
import Empty from "./Empty";
import { Button, Spinner, toast, toastError } from "./ui";

export default function ModInstaller({ server, onBusy }: { server: Server; onBusy: (busy: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("relevance");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const noun = folderFor(server.kind) === "mods" ? "mod" : "plugin";

  useEffect(() => {
    let alive = true;
    setHits(null);
    setError("");
    const timer = setTimeout(() => {
      search(server, query, sort).then(
        (h) => {
          if (!alive) return;
          setHits(h);
          setMore(h.length === 24);
        },
        (e) => alive && setError(String(e)),
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [server.id, query, sort]);

  const loadMore = async () => {
    try {
      const next = await search(server, query, sort, hits!.length);
      setHits([...hits!, ...next]);
      setMore(next.length === 24);
    } catch (e) {
      toastError(e);
    }
  };

  // One install at a time keeps the dependency bookkeeping consistent.
  const run = async (key: string, project: string, version?: string) => {
    setWorking(key);
    onBusy(true);
    try {
      const added = await install(server, project, version);
      toast(added.length ? `Installed ${added.join(", ")}. Restart the server to load it.` : "Already installed");
    } catch (e) {
      toastError(e);
    }
    setWorking(null);
    onBusy(false);
  };

  const fromLink = () => {
    try {
      const { project, version } = parseLink(link);
      void run("link", project, version).then(() => setLink(""));
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3">
      <form
        className="glass flex gap-2 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          fromLink();
        }}
      >
        <img src={modrinth} alt="Modrinth" className="h-9 w-9 shrink-0 rounded-lg" />
        <input className="field" placeholder="Paste Modrinth link (project or version URL)" value={link} onChange={(e) => setLink(e.target.value)} />
        <Button type="submit" tone="amethyst" disabled={!link.trim() || working !== null}>
          {working === "link" && <Spinner />} Install from link
        </Button>
      </form>
      <div className="flex gap-2">
        <input className="field" placeholder={`Search ${noun}s for ${server.kind} ${server.mc_version}`} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Sort by" className="field !w-40" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="relevance">Relevance</option>
          <option value="downloads">Downloads</option>
          <option value="updated">Updated</option>
        </select>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {error && <p className="text-coral">{error}</p>}
        {!hits && !error && (
          <div className="flex items-center gap-2 text-muted">
            <Spinner /> Searching Modrinth…
          </div>
        )}
        {hits?.length === 0 && <Empty mood="sweat" title={`No compatible ${noun}s found`}>Try another word, or sort by Downloads.</Empty>}
        <div className="grid gap-3 lg:grid-cols-2">
          {hits?.map((h) => (
            <motion.article key={h.project_id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass flex gap-3 p-3">
              {h.icon_url ? <img src={h.icon_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg" /> : <div className="h-12 w-12 shrink-0 rounded-lg bg-raised" />}
              <div className="min-w-0 flex-1">
                <button type="button" className="font-head font-semibold hover:text-amethyst" onClick={() => void openUrl(`https://modrinth.com/project/${h.slug}`)}>
                  {h.title}
                </button>
                <p className="line-clamp-2 text-xs text-muted">{h.description}</p>
                <p className="mt-1 flex items-center gap-1 font-mono text-xs text-muted">
                  <Download className="h-3 w-3" /> {h.downloads.toLocaleString()}
                </p>
              </div>
              <Button tone="emerald" className="self-center" disabled={working !== null} onClick={() => void run(h.project_id, h.project_id)}>
                {working === h.project_id ? <Spinner /> : <Download className="h-4 w-4" />}
                Install
              </Button>
            </motion.article>
          ))}
        </div>
        {more && hits && (
          <div className="py-3 text-center">
            <Button onClick={() => void loadMore()}>Load more</Button>
          </div>
        )}
      </div>
    </div>
  );
}
