import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // Midnight-gala base: inky navy surfaces with champagne-gold accents.
        base: "#05070F",
        stage: "#0A1020",
        surface: "#0E1526",
        panel: "#131C31",
        raised: "#1A2540",
        higher: "#223052",
        blurple: {
          DEFAULT: "#3E63DD",
          hover: "#3151C4",
        },
        plum: {
          DEFAULT: "#F2C66D",
          soft: "#FFE1A6",
          fuchsia: "#F1A9B8",
          deep: "#8C5E1C",
        },
        gold: {
          DEFAULT: "#F2C66D",
          bright: "#FFE1A6",
          deep: "#C9973B",
          dim: "#8C6B2F",
        },
        ink: "#F7F2E6",
        muted: "#A7AFC4",
        subtle: "#7B849B",
        "discord-green": "#4ADE80",
        "discord-yellow": "#FBBF24",
        "discord-red": "#FB7185",
      },
      fontFamily: {
        sans: [
          "Plus Jakarta Sans Variable",
          "Plus Jakarta Sans",
          "Inter Variable",
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "sans-serif",
        ],
        display: [
          "Sora Variable",
          "Sora",
          "Plus Jakarta Sans Variable",
          "ui-sans-serif",
          "system-ui",
          "sans-serif",
        ],
        serif: ["Instrument Serif", "Georgia", "Cambria", "serif"],
        mono: [
          "JetBrains Mono Variable",
          "JetBrains Mono",
          "ui-monospace",
          "monospace",
        ],
      },
      boxShadow: {
        popover: "0 8px 24px rgba(0, 0, 0, 0.45)",
        drawer: "-16px 0 48px rgba(0, 0, 0, 0.6)",
        glow: "0 24px 60px -24px rgba(242, 198, 109, 0.55)",
      },
      keyframes: {
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "drawer-in": {
          "0%": { transform: "translateX(28px)", opacity: "0.6" },
          "100%": { transform: "translateX(0)", opacity: "1" },
        },
        "backdrop-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "card-rise": {
          "0%": { opacity: "0", transform: "translateY(22px) scale(0.975)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "float-slow": {
          "0%, 100%": { transform: "translateY(0) rotate(var(--tilt, 0deg))" },
          "50%": { transform: "translateY(-12px) rotate(var(--tilt, 0deg))" },
        },
        "spin-slow": {
          "0%": { transform: "rotate(0deg)" },
          "100%": { transform: "rotate(360deg)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        "pulse-dot": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.45", transform: "scale(0.8)" },
        },
        "toast-in": {
          "0%": { opacity: "0", transform: "translateY(16px) scale(0.96)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "glow-ring": {
          "0%": { boxShadow: "0 0 0 0 rgba(242, 198, 109, 0.55)" },
          "100%": { boxShadow: "0 0 0 14px rgba(242, 198, 109, 0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 0.18s ease-out both",
        "drawer-in": "drawer-in 0.28s cubic-bezier(0.22, 1, 0.36, 1) both",
        "backdrop-in": "backdrop-in 0.2s ease-out both",
        "card-rise": "card-rise 0.55s cubic-bezier(0.22, 1, 0.36, 1) both",
        "float-slow": "float-slow 7s ease-in-out infinite",
        "spin-slow": "spin-slow 60s linear infinite",
        shimmer: "shimmer 1.8s linear infinite",
        "pulse-dot": "pulse-dot 2s ease-in-out infinite",
        "toast-in": "toast-in 0.35s cubic-bezier(0.22, 1, 0.36, 1) both",
        "glow-ring": "glow-ring 1.6s ease-out 2",
      },
    },
  },
  plugins: [],
};

export default config;
