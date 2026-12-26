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
        base: "#0D0A14",
        stage: "#14101D",
        surface: "#191424",
        panel: "#1F192C",
        raised: "#271F37",
        higher: "#2F2640",
        blurple: {
          DEFAULT: "#8B5CF6",
          hover: "#7C3AED",
        },
        plum: {
          DEFAULT: "#C084FC",
          soft: "#C4B5FD",
          fuchsia: "#E879F9",
          deep: "#5B21B6",
        },
        ink: "#F4F1FA",
        muted: "#A29AB4",
        subtle: "#8B829E",
        "discord-green": "#34D399",
        "discord-yellow": "#FBBF24",
        "discord-red": "#FB7185",
      },
      fontFamily: {
        sans: [
          "Inter Variable",
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono Variable",
          "JetBrains Mono",
          "ui-monospace",
          "monospace",
        ],
      },
      boxShadow: {
        popover: "0 8px 24px rgba(0, 0, 0, 0.4)",
        drawer: "-16px 0 48px rgba(0, 0, 0, 0.55)",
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
      },
      animation: {
        "fade-in": "fade-in 0.18s ease-out both",
        "drawer-in": "drawer-in 0.28s cubic-bezier(0.22, 1, 0.36, 1) both",
        "backdrop-in": "backdrop-in 0.2s ease-out both",
      },
    },
  },
  plugins: [],
};

export default config;
