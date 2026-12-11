/** Kubo, the squishy voxel cube mascot. */
import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import { play } from "../lib/sound";

export type Mood = "idle" | "sleep" | "online" | "work" | "sweat" | "party" | "cheer" | "shock";
export type Hat = "party" | "tophat" | "crown" | null;

/** Kubo earns a hat at 3, 5 and 10 servers made. */
export const hatFor = (made: number): Hat => (made >= 10 ? "crown" : made >= 5 ? "tophat" : made >= 3 ? "party" : null);

const BOUNCE: Record<Mood, object> = {
  idle: { y: [0, -4, 0], transition: { repeat: Infinity, duration: 3 } },
  sleep: { y: [0, 1, 0], scaleY: [1, 0.95, 1], transition: { repeat: Infinity, duration: 3.5 } },
  online: { y: [0, -10, 0], scaleX: [1.06, 0.96, 1.06], scaleY: [0.94, 1.05, 0.94], transition: { repeat: Infinity, duration: 1.1 } },
  work: { rotate: [-3, 3, -3], transition: { repeat: Infinity, duration: 0.7 } },
  sweat: { x: [-1.5, 1.5, -1.5], transition: { repeat: Infinity, duration: 0.25 } },
  party: { y: [0, -18, 0], rotate: [0, -8, 8, 0], transition: { repeat: Infinity, duration: 0.8 } },
  cheer: { y: [0, -16, 0], scaleY: [0.9, 1.08, 0.9], transition: { repeat: Infinity, duration: 0.5 } },
  shock: { x: [-2, 2, -2], scale: [1, 1.07, 1], transition: { repeat: Infinity, duration: 0.18 } },
};

function Face({ mood }: { mood: Mood }) {
  if (mood === "sleep") {
    return <path d="M30 58h14M62 58h14" stroke="#0D1117" strokeWidth="4" strokeLinecap="round" />;
  }
  const happy = mood === "party" || mood === "cheer";
  return (
    <>
      {mood === "shock" ? (
        <>
          <circle cx="37" cy="56" r="9" fill="#fff" />
          <circle cx="69" cy="56" r="9" fill="#fff" />
          <circle cx="37" cy="56" r="3.5" fill="#0D1117" />
          <circle cx="69" cy="56" r="3.5" fill="#0D1117" />
        </>
      ) : happy ? (
        <path d="M30 60q7-12 14 0M62 60q7-12 14 0" stroke="#0D1117" strokeWidth="4.5" fill="none" strokeLinecap="round" />
      ) : (
        <motion.g animate={{ scaleY: [1, 1, 0.1, 1] }} transition={{ repeat: Infinity, duration: 4, times: [0, 0.92, 0.96, 1] }} style={{ originY: "56px" }}>
          <rect x="31" y="48" width="12" height="16" rx="4" fill="#0D1117" />
          <rect x="63" y="48" width="12" height="16" rx="4" fill="#0D1117" />
          <circle cx="40" cy="52" r="2.6" fill="#fff" />
          <circle cx="72" cy="52" r="2.6" fill="#fff" />
        </motion.g>
      )}
      {mood === "shock" ? (
        <ellipse cx="53" cy="76" rx="5" ry="6.5" fill="#0D1117" />
      ) : (
        <path d={mood === "sweat" ? "M45 76q8-6 16 0" : "M45 72q8 8 16 0"} stroke="#0D1117" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      )}
    </>
  );
}

function HatShape({ hat }: { hat: Exclude<Hat, null> }) {
  if (hat === "party") {
    return (
      <>
        <path d="M53 -4 38 22h30Z" fill="#FFB84D" stroke="#0D1117" strokeWidth="2" strokeLinejoin="round" />
        <path d="M46 8h14M42 15h22" stroke="#FF5773" strokeWidth="3" />
        <circle cx="53" cy="-5" r="4.5" fill="#9D7BFF" />
      </>
    );
  }
  if (hat === "tophat") {
    return (
      <>
        <rect x="40" y="-2" width="26" height="22" rx="3" fill="#161C26" stroke="#9D7BFF" strokeWidth="2" />
        <rect x="40" y="11" width="26" height="5" fill="#9D7BFF" />
        <rect x="32" y="17" width="42" height="6" rx="3" fill="#161C26" stroke="#9D7BFF" strokeWidth="2" />
      </>
    );
  }
  return (
    <>
      <path d="M34 23V4l10 9 9-13 9 13 10-9v19Z" fill="#FFB84D" stroke="#0D1117" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="53" cy="15" r="2.8" fill="#FF5773" />
    </>
  );
}

export default function Kubo({ mood = "idle", size = 80, interactive = true, hat = null }: { mood?: Mood; size?: number; interactive?: boolean; hat?: Hat }) {
  const [burst, setBurst] = useState(0);
  const [squish, setSquish] = useState(false);
  const color = mood === "work" ? "#9D7BFF" : mood === "sweat" ? "#FFB84D" : "#2CE59B";

  const poke = () => {
    if (!interactive) return;
    play("pop");
    setBurst((b) => b + 1);
    setSquish(true);
    setTimeout(() => setSquish(false), 350);
  };

  return (
    <button type="button" onClick={poke} tabIndex={interactive ? 0 : -1} aria-label={`Kubo is ${mood}`} className="relative shrink-0" style={{ width: size, height: size }}>
      <motion.div animate={squish ? { scaleX: [1, 1.3, 0.85, 1.08, 1], scaleY: [1, 0.7, 1.18, 0.95, 1] } : { scaleX: 1, scaleY: 1 }} transition={{ duration: 0.35 }}>
        <motion.svg viewBox="0 0 106 106" width={size} height={size} animate={BOUNCE[mood] as never} style={{ originY: 1, overflow: "visible", filter: mood === "sleep" ? "saturate(0.55)" : `drop-shadow(0 0 ${mood === "online" ? 12 : 6}px ${color}77)` }}>
          <rect x="12" y="20" width="82" height="76" rx="20" fill={color} />
          {/* darker side and glossy top give the voxel volume */}
          <path d="M78 24c10 3 16 10 16 20v32c0 11-8 20-20 20 6-4 8-10 8-18V44c0-9-1-15-4-20Z" fill="#000" opacity="0.18" />
          <rect x="20" y="25" width="50" height="13" rx="6.5" fill="#fff" opacity="0.38" />
          <rect x="20" y="42" width="7" height="12" rx="3.5" fill="#fff" opacity="0.28" />
          <Face mood={mood} />
          {hat && <HatShape hat={hat} />}
          {mood === "work" && (
            <motion.path
              animate={{ rotate: [-20, 25, -20] }}
              transition={{ repeat: Infinity, duration: 0.7 }}
              d="M88 58a11 11 0 0 1 12-14l-6 7 5 6 7-5a11 11 0 0 1-12 13L82 80l-7-7Z"
              fill="#F3F6FC"
              stroke="#0D1117"
              strokeWidth="2"
            />
          )}
          {mood === "sweat" && (
            <motion.path animate={{ y: [0, 22], opacity: [1, 0] }} transition={{ repeat: Infinity, duration: 1 }} d="M92 26q9 13 0 15t0-15Z" fill="#7EC8FF" />
          )}
        </motion.svg>
      </motion.div>
      {mood === "shock" && <span className="absolute -top-2 right-0 font-head text-lg font-extrabold text-amber">!</span>}
      {mood === "sleep" && (
        <motion.span className="absolute -top-1 right-0 font-head text-xs font-extrabold text-muted" animate={{ y: [4, -8], opacity: [0, 1, 0] }} transition={{ repeat: Infinity, duration: 2.4 }}>
          Zzz
        </motion.span>
      )}
      <AnimatePresence>
        {burst > 0 && (
          <span key={burst} className="pointer-events-none absolute inset-0">
            {Array.from({ length: 10 }, (_, i) => (
              <motion.span
                key={i}
                className="absolute left-1/2 top-1/2 h-2 w-2 rounded-full bg-[#C8FF4D] shadow-[0_0_8px_#9BFF3D]"
                initial={{ x: 0, y: 0, opacity: 1 }}
                animate={{ x: Math.cos((i / 10) * 6.28) * size * 0.8, y: Math.sin((i / 10) * 6.28) * size * 0.8, opacity: 0, scale: 0.4 }}
                transition={{ duration: 0.7, ease: "easeOut" }}
              />
            ))}
          </span>
        )}
      </AnimatePresence>
    </button>
  );
}

export function Confetti({ pieces = 90 }: { pieces?: number }) {
  const colors = ["#2CE59B", "#9D7BFF", "#FFB84D", "#FF5773", "#F3F6FC"];
  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden" aria-hidden>
      {Array.from({ length: pieces }, (_, i) => (
        <motion.span
          key={i}
          className="absolute -top-4 h-3 w-2 rounded-sm"
          style={{ left: `${(i * 37) % 100}%`, background: colors[i % colors.length] }}
          initial={{ y: -20, rotate: 0, opacity: 1 }}
          animate={{ y: "105vh", rotate: (i % 2 ? 1 : -1) * 720, x: ((i % 7) - 3) * 24, opacity: [1, 1, 0] }}
          transition={{ duration: 2.2 + (i % 9) * 0.22, delay: (i % 12) * 0.08, ease: "easeIn" }}
        />
      ))}
    </div>
  );
}

/** A few firework bursts, for milestone servers. */
export function Fireworks() {
  const colors = ["#2CE59B", "#9D7BFF", "#FFB84D", "#FF5773", "#F3F6FC"];
  const spots = [[20, 25], [75, 20], [50, 40], [30, 60], [80, 55], [12, 45]];
  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden" aria-hidden>
      {spots.map(([x, y], b) =>
        Array.from({ length: 16 }, (_, i) => (
          <motion.span
            key={`${b}-${i}`}
            className="absolute h-2 w-2 rounded-full"
            style={{ left: `${x}%`, top: `${y}%`, background: colors[(b + i) % colors.length], boxShadow: `0 0 8px ${colors[(b + i) % colors.length]}` }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 1 }}
            animate={{ x: Math.cos((i / 16) * 6.28) * 90, y: Math.sin((i / 16) * 6.28) * 90 + 30, opacity: [0, 1, 0], scale: 0.3 }}
            transition={{ duration: 1.3, delay: b * 0.45, ease: "easeOut" }}
          />
        )),
      )}
    </div>
  );
}
