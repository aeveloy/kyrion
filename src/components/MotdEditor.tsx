import { useEffect, useRef, useState } from "react";
import { MC_COLORS, parseSpans, type Span } from "../lib/text";

const FORMATS: [code: string, label: string, title: string][] = [
  ["l", "B", "Bold"],
  ["o", "I", "Italic"],
  ["n", "U", "Underline"],
  ["m", "S", "Strikethrough"],
  ["k", "?#", "Obfuscated"],
  ["r", "Reset", "Reset"],
];

function Scramble({ text }: { text: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 80);
    return () => clearInterval(t);
  }, []);
  const pool = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#$%&";
  return <>{[...text].map((c) => (c === " " ? " " : pool[Math.floor(Math.random() * pool.length)])).join("")}</>;
}

export function Spans({ spans }: { spans: Span[] }) {
  return (
    <>
      {spans.map((s, i) => (
        <span
          key={i}
          style={{
            color: s.color,
            fontWeight: s.bold ? 700 : undefined,
            fontStyle: s.italic ? "italic" : undefined,
            textDecoration: [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ") || undefined,
          }}
        >
          {s.obfuscated ? <Scramble text={s.text} /> : s.text}
        </span>
      ))}
    </>
  );
}

export default function MotdEditor({ value, onChange, name, icon }: { value: string; onChange: (v: string) => void; name: string; icon: string | null }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const limit = (v: string) => v.split("\n").slice(0, 2).join("\n");

  const insert = (code: string) => {
    const box = ref.current!;
    const at = box.selectionStart;
    onChange(limit(value.slice(0, at) + "§" + code + value.slice(at)));
    requestAnimationFrame(() => {
      box.focus();
      box.setSelectionRange(at + 2, at + 2);
    });
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-1">
        {Object.entries(MC_COLORS).map(([code, color]) => (
          <button key={code} type="button" title={`§${code}`} aria-label={`Color §${code}`} onClick={() => insert(code)} className="h-6 w-6 rounded-md border border-line transition hover:scale-110 active:scale-95" style={{ background: color }} />
        ))}
        {FORMATS.map(([code, label, title]) => (
          <button key={code} type="button" title={title} onClick={() => insert(code)} className="h-6 min-w-6 rounded-md border border-line bg-raised px-1.5 font-mono text-xs hover:border-amethyst active:scale-95">
            {label}
          </button>
        ))}
      </div>
      <textarea
        ref={ref}
        aria-label="Message of the day"
        className="field h-16 resize-none font-mono"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(limit(e.target.value))}
      />
      {/* Mimics a row of the multiplayer server list. */}
      <div className="mt-2 flex gap-3 overflow-hidden rounded-lg bg-black p-2 font-mc">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center bg-[#222] text-xl text-[#666]">
          {icon ? <img src={icon} alt="Server icon" className="h-16 w-16 [image-rendering:pixelated]" /> : "?"}
        </div>
        <div className="min-w-0 flex-1 text-[15px] leading-5">
          <div className="truncate text-white">{name || "Minecraft Server"}</div>
          {value.split("\n").map((line, i) => (
            <div key={i} className="h-5 overflow-hidden whitespace-pre text-[#AAAAAA]">
              <Spans spans={parseSpans(line)} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
