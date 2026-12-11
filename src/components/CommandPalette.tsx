/** Ctrl+K: type to find an action. */
import { useState } from "react";
import { Modal } from "./ui";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export default function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = commands.filter((c) => words.every((w) => `${c.label} ${c.hint ?? ""}`.toLowerCase().includes(w)));
  const pick = Math.min(index, Math.max(0, shown.length - 1));

  const choose = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <Modal onClose={onClose}>
      <input
        autoFocus
        className="field"
        placeholder="Type a command, e.g. backup"
        aria-label="Command"
        value={query}
        onChange={(e) => (setQuery(e.target.value), setIndex(0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setIndex((pick + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(shown[pick]);
          }
        }}
      />
      <ul className="mt-3 max-h-72 space-y-1 overflow-auto">
        {shown.length === 0 && <li className="p-3 text-muted">Nothing matches.</li>}
        {shown.map((c, i) => (
          <li key={c.id}>
            <button type="button" onMouseEnter={() => setIndex(i)} onClick={() => choose(c)} className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left ${i === pick ? "bg-raised text-ink" : "text-muted"}`}>
              <span>{c.label}</span>
              {c.hint && <span className="text-xs text-muted">{c.hint}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
