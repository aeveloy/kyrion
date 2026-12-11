/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#0D1117",
        card: "#161C26",
        raised: "#1F2836",
        line: "#2D394B",
        emerald: "#2CE59B",
        amethyst: "#9D7BFF",
        amber: "#FFB84D",
        coral: "#FF5773",
        ink: "#F3F6FC",
        muted: "#8B98B0",
      },
      fontFamily: {
        head: ['"Plus Jakarta Sans"', "sans-serif"],
        sans: ["Inter", "sans-serif"],
        mono: ['"JetBrains Mono"', "monospace"],
        mc: ["Monocraft", '"JetBrains Mono"', "monospace"],
      },
      borderRadius: { card: "14px" },
    },
  },
  plugins: [],
};
