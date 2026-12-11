/** A ready-to-paste invitation for friends. */
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Server } from "../lib/api";
import { play } from "../lib/sound";
import { KINDS } from "./Wizard";
import Kubo from "./Kubo";
import { Button, Modal, toast, toastError } from "./ui";

const MAX_MODS = 12;

export default function Invite({ server, address, onClose }: { server: Server; address: string | null; onClose: () => void }) {
  const kind = KINDS.find((k) => k.kind === server.kind)!;
  const modded = kind.group === "Modded";
  const [mods, setMods] = useState<string[] | null>(modded ? null : []);

  useEffect(() => {
    if (!modded) return;
    api.listDir(server.id, "mods").then(
      (list) => setMods(list.filter((e) => !e.is_dir && e.name.endsWith(".jar")).map((e) => e.name.replace(/\.jar$/, ""))),
      () => setMods([]),
    );
  }, [server.id, modded]);

  const lines = [
    "Join my Minecraft server!",
    `Address: ${address ?? "(my IP is not available right now)"}`,
    `Version: ${kind.name} ${server.mc_version} (Java Edition)`,
    modded
      ? mods?.length
        ? `You need the same mods: ${mods.slice(0, MAX_MODS).join(", ")}${mods.length > MAX_MODS ? ` and ${mods.length - MAX_MODS} more` : ""}. Install ${kind.name} ${server.mc_version} first.`
        : `Install ${kind.name} ${server.mc_version} first, then ask me for the mod list.`
      : "No mods needed. Normal Minecraft works.",
    "",
    "Made with Kyrion, your PC hoster",
  ];
  const text = lines.join("\n");

  const copy = () =>
    navigator.clipboard.writeText(text).then(() => {
      play("ok");
      toast("Invite copied. Paste it to your friends.");
      onClose();
    }, toastError);

  return (
    <Modal onClose={onClose}>
      <div className="flex items-center gap-3">
        <Kubo mood="cheer" size={48} />
        <h2 className="text-lg">Invite friends</h2>
      </div>
      <pre className="selectable mt-3 whitespace-pre-wrap rounded-xl border border-line bg-canvas p-3 font-sans text-sm">{text}</pre>
      <p className="mt-2 text-xs text-muted">Only send this to people you trust. It contains your IP address.</p>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Close</Button>
        <Button tone="emerald" disabled={!address || mods === null} onClick={() => void copy()}>
          <Copy className="h-4 w-4" /> Copy invite
        </Button>
      </div>
    </Modal>
  );
}
