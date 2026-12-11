/** Pure text helpers: ordinals, version compare, Minecraft/ANSI color parsing. */

export function ordinal(n: number): string {
  const teen = n % 100;
  if (teen >= 11 && teen <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

export function versionAtLeast(version: string, min: string): boolean {
  const parts = (v: string) => v.split(/\D+/).filter(Boolean).map(Number);
  const a = parts(version);
  const b = parts(min);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export const MC_COLORS: Record<string, string> = {
  "0": "#000000", "1": "#0000AA", "2": "#00AA00", "3": "#00AAAA",
  "4": "#AA0000", "5": "#AA00AA", "6": "#FFAA00", "7": "#AAAAAA",
  "8": "#555555", "9": "#5555FF", a: "#55FF55", b: "#55FFFF",
  c: "#FF5555", d: "#FF55FF", e: "#FFFF55", f: "#FFFFFF",
};

export interface Span {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  obfuscated?: boolean;
}

type Style = Omit<Span, "text">;

const ANSI_16: Record<number, string> = {
  30: "#5b6477", 31: "#FF5773", 32: "#2CE59B", 33: "#FFB84D", 34: "#6AA8FF", 35: "#9D7BFF", 36: "#55E0E0", 37: "#D7DDEA",
  90: "#8B98B0", 91: "#FF8095", 92: "#7DF5C4", 93: "#FFD38A", 94: "#97C2FF", 95: "#BDA6FF", 96: "#94F0F0", 97: "#FFFFFF",
};

function ansi(codes: number[], style: Style): Style {
  let next = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    if (c === 0) next = {};
    else if (c === 1) next.bold = true;
    else if (c === 3) next.italic = true;
    else if (c === 4) next.underline = true;
    else if (c === 9) next.strike = true;
    else if (c === 39) delete next.color;
    else if (c === 38 && codes[i + 1] === 2) {
      next.color = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
      i += 4;
    } else if (c === 38 && codes[i + 1] === 5) {
      const n = codes[i + 2];
      next.color = ANSI_16[n < 8 ? 30 + n : n < 16 ? 82 + n : 37];
      i += 2;
    } else if (ANSI_16[c]) next.color = ANSI_16[c];
  }
  return next;
}

/** Splits a line carrying § codes and/or ANSI escapes into styled spans. */
export function parseSpans(input: string): Span[] {
  const spans: Span[] = [];
  let style: Style = {};
  let buffer = "";
  const flush = () => {
    if (buffer) spans.push({ text: buffer, ...style });
    buffer = "";
  };
  for (let i = 0; i < input.length; i++) {
    if (input[i] === "\x1b" && input[i + 1] === "[") {
      const match = /^\x1b\[([0-9;]*)([A-Za-z])/.exec(input.slice(i));
      if (match) {
        flush();
        if (match[2] === "m") style = ansi(match[1].split(";").map(Number), style);
        i += match[0].length - 1;
        continue;
      }
    }
    if (input[i] === "§" && i + 1 < input.length) {
      const code = input[i + 1].toLowerCase();
      flush();
      // Like the game: a color code also clears bold, italic and friends.
      if (MC_COLORS[code]) style = { color: MC_COLORS[code] };
      else if (code === "l") style = { ...style, bold: true };
      else if (code === "o") style = { ...style, italic: true };
      else if (code === "n") style = { ...style, underline: true };
      else if (code === "m") style = { ...style, strike: true };
      else if (code === "k") style = { ...style, obfuscated: true };
      else if (code === "r") style = {};
      i++;
      continue;
    }
    buffer += input[i];
  }
  flush();
  return spans;
}

export type Level = "INFO" | "WARN" | "ERROR";

export function logLevel(line: string): Level {
  if (/\b(ERROR|FATAL|SEVERE)\b|Exception\b|^\s+at /.test(line)) return "ERROR";
  if (/\bWARN(ING)?\b/.test(line)) return "WARN";
  return "INFO";
}

/** The player named in a join, leave, login or chat line. */
export function playerOf(line: string): string | null {
  const m = /\]: (?:<(\w{3,16})> |(\w{3,16}) (?:joined the game|left the game|lost connection)|(\w{3,16})\[\/)/.exec(line);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
}

export const isExplosion = (line: string) => /was blown up by|blew up|exploded/.test(line);
