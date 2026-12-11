/** First-server walkthrough: Kubo points at whichever element carries data-tour="<target>". */
import { motion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Kubo from "./Kubo";
import { Button } from "./ui";

export interface Tip {
  target: string;
  text: string;
}

/** Below, above or beside the target, and never off screen. */
function placeBubble(r: DOMRect, w: number, h: number, vw: number, vh: number) {
  const gap = 12;
  const clamp = (v: number, max: number) => Math.max(gap, Math.min(v, max - gap));
  const left = clamp(r.left, vw - w);
  if (r.bottom + gap + h <= vh - gap) return { left, top: Math.max(gap, r.bottom + gap) };
  if (r.top - gap - h >= gap) return { left, top: Math.min(r.top - gap - h, vh - h - gap) };
  if (r.right + gap + w <= vw - gap) return { left: r.right + gap, top: clamp(r.top, vh - h) };
  if (r.left - gap - w >= gap) return { left: r.left - gap - w, top: clamp(r.top, vh - h) };
  // The target fills the window: sit in its lower right corner.
  return { left: vw - w - 24, top: vh - h - 72 };
}

export default function Tutorial({ tips, onSkip }: { tips: Tip[]; onSkip: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const tip = tips[Math.min(index, tips.length - 1)];
  const bubble = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(160);

  useLayoutEffect(() => {
    const h = bubble.current?.offsetHeight;
    if (h && h !== height) setHeight(h);
  });

  useLayoutEffect(() => {
    document.querySelector(`[data-tour="${tip.target}"]`)?.scrollIntoView({ block: "center" });
  }, [tip.target]);

  // Targets move with scrolling and animations, so follow them.
  useEffect(() => {
    const measure = () => setRect(document.querySelector(`[data-tour="${tip.target}"]`)?.getBoundingClientRect() ?? null);
    measure();
    const timer = setInterval(measure, 150);
    return () => clearInterval(timer);
  }, [tip.target]);

  if (!rect || index >= tips.length) return null;
  const width = 320;
  const done = index >= tips.length - 1;
  const place = placeBubble(rect, width, height, window.innerWidth, window.innerHeight);

  return (
    <>
      {/* The huge outer shadow darkens everything except the explained element; clicks pass through. */}
      <div className="pointer-events-none fixed z-20 rounded-card ring-2 ring-amethyst shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]" style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }} />
      <motion.div
        ref={bubble}
        key={tip.target}
        initial={{ scale: 0.92 }}
        animate={{ scale: 1 }}
        className="fixed z-20 rounded-card border border-amethyst bg-raised p-3 text-ink shadow-2xl"
        style={{ width, ...place }}
      >
        <div className="flex gap-3">
          <Kubo size={44} mood="idle" />
          <p className="leading-snug">{tip.text}</p>
        </div>
        <div className="mt-3 flex items-center justify-between">
          <button type="button" className="text-muted underline hover:text-ink" onClick={onSkip}>
            Skip Tutorial
          </button>
          <span className="font-mono text-xs text-muted">
            {index + 1}/{tips.length}
          </span>
          <Button tone="amethyst" className="!px-3 !py-1" onClick={() => setIndex(index + 1)}>
            {done ? "Got it" : "Next"}
          </Button>
        </div>
      </motion.div>
    </>
  );
}
