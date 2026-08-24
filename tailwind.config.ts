import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        background: "#131315",
        surface: "#131315",
        "surface-dim": "#131315",
        "surface-bright": "#39393b",
        "surface-container-lowest": "#0e0e10",
        "surface-container-low": "#1c1b1d",
        "surface-container": "#201f22",
        "surface-container-high": "#2a2a2c",
        "surface-container-highest": "#353437",
        "surface-level-1": "#18181B",
        "pane-border": "#3F3F46",
        primary: "#c0c1ff",
        "on-primary": "#1000a9",
        "primary-container": "#8083ff",
        "on-primary-container": "#0d0096",
        secondary: "#4edea3",
        "secondary-glow": "rgba(78, 222, 163, 0.5)",
        "on-surface": "#e5e1e4",
        "on-surface-variant": "#c7c4d7",
        outline: "#908fa0",
        "outline-variant": "#464554",
        tertiary: "#ffb783",
        ink: "#090a0f",
        panel: "#10131d",
        panel2: "#151927",
        line: "#252b3b",
        accent: "#7c8cff"
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "sans-serif"],
        mono: ["Geist", "SFMono-Regular", "Consolas", "monospace"]
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(124,140,255,.22), 0 18px 60px rgba(0,0,0,.35)",
        panel: "0 16px 40px rgba(0,0,0,0.32)"
      },
      spacing: {
        sidebar: "240px",
        list: "320px",
        xs: "4px",
        sm: "8px",
        md: "16px",
        lg: "24px",
        xl: "32px"
      }
    }
  },
  plugins: []
} satisfies Config;
