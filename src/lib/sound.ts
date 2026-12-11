/** Tiny synthesized sound effects. Off until the user turns them on. */
let ctx: AudioContext | null = null;

export const soundOn = () => localStorage.getItem("sound") === "1";
export const setSound = (on: boolean) => localStorage.setItem("sound", on ? "1" : "0");

// [frequency in Hz, length in seconds] played one after another
const TUNES = {
  click: [[700, 0.03]],
  pop: [[480, 0.05], [760, 0.07]],
  ok: [[523, 0.08], [659, 0.08], [784, 0.14]],
  join: [[659, 0.07], [880, 0.12]],
} as const;

export function play(name: keyof typeof TUNES) {
  if (!soundOn()) return;
  ctx ??= new AudioContext();
  let at = ctx.currentTime;
  for (const [freq, length] of TUNES[name]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.06, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length + 0.02);
    at += length;
  }
}
