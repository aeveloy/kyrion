/** Per-server accent colors, remembered on this PC. */
export const THEMES = [
  { id: "overworld", name: "Overworld", color: "#2CE59B" },
  { id: "nether", name: "Nether", color: "#FF5773" },
  { id: "end", name: "The End", color: "#9D7BFF" },
  { id: "desert", name: "Desert", color: "#FFB84D" },
] as const;

export const loadThemes = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem("themes") ?? "{}");
  } catch {
    return {};
  }
};

export const saveThemes = (t: Record<string, string>) => localStorage.setItem("themes", JSON.stringify(t));

export const accentOf = (themes: Record<string, string>, id: string | undefined) => (THEMES.find((t) => t.id === themes[id ?? ""]) ?? THEMES[0]).color;
