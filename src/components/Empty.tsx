/** Friendly empty state: Kubo plus a line of text. */
import type { ReactNode } from "react";
import Kubo, { type Mood } from "./Kubo";

export default function Empty({ mood = "idle", title, children }: { mood?: Mood; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 p-6 text-center">
      <Kubo mood={mood} size={72} />
      <div className="font-head font-semibold">{title}</div>
      {children && <p className="max-w-xs text-muted">{children}</p>}
    </div>
  );
}
