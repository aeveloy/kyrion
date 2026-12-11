import { useCallback, useEffect, useState } from "react";
import { api, type ListName, type Phase, type PlayerEntry, type Server } from "../lib/api";
import Empty from "./Empty";
import { Button, confirmDialog, promptDialog, toastError } from "./ui";

const LISTS: [ListName, string][] = [
  ["ops", "Operators"],
  ["whitelist", "Whitelist"],
  ["banned", "Banned Players"],
];

function Head({ name }: { name: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <div className="h-8 w-8 rounded bg-line" />;
  return <img src={`https://minotar.net/avatar/${encodeURIComponent(name)}/32`} alt="" className="h-8 w-8 rounded [image-rendering:pixelated]" onError={() => setBroken(true)} />;
}

export default function Players({ server, phase, online }: { server: Server; phase: Phase | null; online: string[] }) {
  const [lists, setLists] = useState<Record<ListName, PlayerEntry[]>>({ ops: [], whitelist: [], banned: [] });
  const [tab, setTab] = useState<ListName>("ops");
  const [name, setName] = useState("");

  const refresh = useCallback(() => {
    Promise.all(LISTS.map(([l]) => api.playerList(server.id, l))).then(([ops, whitelist, banned]) => setLists({ ops, whitelist, banned }), toastError);
  }, [server.id]);

  useEffect(() => {
    refresh();
    // The running server rewrites these files after our commands.
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const edit = async (list: ListName, who: string, add: boolean) => {
    try {
      await api.editPlayerList(server.id, list, who, add);
      setTimeout(refresh, 400);
    } catch (e) {
      toastError(e);
    }
  };

  const isOp = (who: string) => lists.ops.some((o) => o.name.toLowerCase() === who.toLowerCase());

  const kick = (who: string) => api.command(server.id, `kick ${who}`).catch(toastError);
  const ban = async (who: string) => {
    if (await confirmDialog({ title: `Ban ${who}?`, body: "They will be disconnected and unable to rejoin until pardoned.", confirm: "Ban", danger: true })) await edit("banned", who, true);
  };
  const whisper = async (who: string) => {
    const message = await promptDialog({ title: `Whisper to ${who}`, confirm: "Send" });
    if (message) api.command(server.id, `tell ${who} ${message}`).catch(toastError);
  };

  return (
    <div className="grid h-full grid-cols-2 gap-3">
      <section className="glass flex min-h-0 flex-col p-4">
        <h3 className="mb-2">Online now ({online.length})</h3>
        <ul className="min-h-0 flex-1 space-y-2 overflow-auto">
          {online.length === 0 && <li>
              <Empty mood={phase === "running" ? "idle" : "sleep"} title={phase === "running" ? "No one is online yet" : "Nobody here, server is asleep"}>
                {phase === "running" ? "Send your friends the address with the Invite button." : "Start the server to see who joins."}
              </Empty>
            </li>}
          {online.map((p) => (
            <li key={p} className="flex flex-wrap items-center gap-2 rounded-xl bg-raised p-2">
              <Head name={p} />
              <span className="min-w-0 flex-1 truncate font-semibold">
                {p} {isOp(p) && <span className="text-xs text-amethyst">OP</span>}
              </span>
              <Button className="!px-2 !py-1 text-xs" onClick={() => void edit("ops", p, !isOp(p))}>
                {isOp(p) ? "De-OP" : "OP"}
              </Button>
              <Button className="!px-2 !py-1 text-xs" onClick={() => void kick(p)}>
                Kick
              </Button>
              <Button className="!px-2 !py-1 text-xs text-coral" onClick={() => void ban(p)}>
                Ban
              </Button>
              <Button className="!px-2 !py-1 text-xs" onClick={() => void whisper(p)}>
                Whisper
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="glass flex min-h-0 flex-col p-4">
        <div className="mb-3 flex gap-1">
          {LISTS.map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)} className={`rounded-lg px-3 py-1.5 font-head text-xs font-semibold ${tab === id ? "bg-amethyst text-canvas" : "bg-raised text-muted"}`}>
              {label} ({lists[id].length})
            </button>
          ))}
        </div>
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void edit(tab, name.trim(), true).then(() => setName(""));
          }}
        >
          <input className="field" placeholder="Add by username" maxLength={17} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" tone="emerald" disabled={!name.trim()}>
            Add
          </Button>
        </form>
        <ul className="min-h-0 flex-1 space-y-1 overflow-auto">
          {lists[tab].length === 0 && <li className="text-muted">This list is empty.</li>}
          {lists[tab].map((p) => (
            <li key={p.uuid ?? p.name} className="flex items-center gap-2 rounded-lg bg-raised p-2">
              <Head name={p.name} />
              <span className="flex-1 truncate">{p.name}</span>
              <Button className="!px-2 !py-1 text-xs text-coral" onClick={() => void edit(tab, p.name, false)}>
                {tab === "banned" ? "Pardon" : "Remove"}
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
