/** server.properties editor, re-read from disk each time the tab is opened or the window regains focus. */
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Phase, type Props, type Server } from "../lib/api";
import { defaultsFor } from "../lib/settings";
import ServerExtras from "./ServerExtras";
import SettingsForm, { type SettingsValue } from "./SettingsForm";
import { Button, Spinner, confirmDialog, toast, toastError } from "./ui";

export default function SettingsTab({ server, phase, theme, onTheme, onSaved, onRemove }: { server: Server; phase: Phase | null; theme: string; onTheme: (id: string) => void; onSaved: () => void; onRemove: () => void }) {
  const [saved, setSaved] = useState<SettingsValue | null>(null);
  const [value, setValue] = useState<SettingsValue | null>(null);
  const [maxRam, setMaxRam] = useState(server.ram_mb);
  const [saving, setSaving] = useState(false);
  const [needsRestart, setNeedsRestart] = useState(false);
  const dirty = !!saved && !!value && JSON.stringify(saved) !== JSON.stringify(value);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const load = useCallback(async () => {
    try {
      const [props, icon, info] = await Promise.all([api.readProps(server.id), api.readIcon(server.id), api.systemInfo(null)]);
      const next: SettingsValue = { name: server.name, ramMb: server.ram_mb, props: { ...defaultsFor(server.mc_version), ...props }, icon, iconSource: null };
      setMaxRam(Math.max(info.max_server_ram_mb, server.ram_mb));
      setSaved(next);
      setValue(next);
    } catch (e) {
      toastError(e);
    }
  }, [server.id, server.name, server.ram_mb, server.mc_version]);

  useEffect(() => {
    void load();
    // Picks up edits made in another program, without clobbering unsaved changes.
    const onFocus = () => !dirtyRef.current && void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  useEffect(() => {
    if (!phase) setNeedsRestart(false);
  }, [phase]);

  if (!value || !saved) return <Spinner />;

  const save = async () => {
    setSaving(true);
    try {
      // Only write what changed, so values the server rewrote meanwhile survive.
      const changes: Props = {};
      for (const [k, v] of Object.entries(value.props)) if (saved.props[k] !== v) changes[k] = v;
      await api.writeProps(server.id, changes, value.ramMb, value.name);
      if (value.iconSource) await api.saveIcon(server.id, value.iconSource);
      setSaved(value);
      if (phase) setNeedsRestart(true);
      toast("Settings saved");
      onSaved();
    } catch (e) {
      toastError(e);
    }
    setSaving(false);
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: `Remove ${server.name} from Kyrion?`,
      body: `The files stay on disk in ${server.path}. Only the entry in Kyrion is removed.`,
      confirm: "Remove",
      danger: true,
    });
    if (ok) onRemove();
  };

  return (
    <div className="h-full overflow-y-auto pr-2">
      {needsRestart && <div className="mb-3 rounded-xl border border-amber bg-amber/10 px-4 py-2 font-semibold text-amber">Restart required to apply changes</div>}
      <SettingsForm value={value} onChange={setValue} mc={server.mc_version} maxRam={maxRam} />
      <ServerExtras server={server} phase={phase} theme={theme} onTheme={onTheme} onSaved={onSaved} />
      <div className="mt-6 flex items-center justify-between gap-3 pb-4">
        <span className="selectable truncate text-xs text-muted">{server.path}</span>
        <Button className="shrink-0 text-coral" disabled={!!phase} onClick={() => void remove()}>
          Remove server
        </Button>
      </div>
      <AnimatePresence>
        {dirty && (
          <motion.div initial={{ y: 80 }} animate={{ y: 0 }} exit={{ y: 80 }} className="sticky bottom-0 flex items-center justify-between rounded-card border border-amethyst bg-raised/95 px-4 py-3 shadow-2xl backdrop-blur">
            <span className="font-semibold">You have unsaved changes</span>
            <span className="flex gap-2">
              <Button onClick={() => setValue(saved)}>Discard</Button>
              <Button tone="emerald" disabled={saving} onClick={() => void save()}>
                {saving && <Spinner />} Save Settings
              </Button>
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
