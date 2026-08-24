import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#090a0f",
        panel: "#10131d",
        panel2: "#151927",
        line: "#252b3b",
        accent: "#7c8cff"
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(124,140,255,.22), 0 18px 60px rgba(0,0,0,.35)"
      }
    }
  },
  plugins: []
} satisfies Config;
