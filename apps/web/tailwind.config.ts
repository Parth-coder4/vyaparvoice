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
        primary: "var(--color-primary, #1a146b)",
        "on-primary": "#ffffff",
        secondary: "var(--color-secondary, #006c49)",
        "on-secondary": "#ffffff",
        "secondary-container": "#a7f3d0",
        "on-secondary-container": "#064e3b",
        "secondary-fixed": "#6ee7b7",
        accent: "var(--color-accent, #10b981)",
        medical: "var(--color-medical, #0d9488)",
        electrical: "var(--color-electrical, #d97706)",
        error: "var(--color-error, #ba1a1a)",
        "error-container": "#ffdad6",
        background: "var(--color-background, #f9f9ff)",
        surface: "var(--color-surface, #ffffff)",
        "surface-container-lowest": "#ffffff",
        "surface-container-low": "#f3f4fb",
        "surface-container": "#eceef8",
        "surface-container-high": "#e2e5f2",
        "inverse-surface": "#1e293b",
        "on-surface": "#111c2d",
        "on-surface-variant": "#4b5563",
        "outline-variant": "#cbd5e1",
        text: "var(--color-text, #111c2d)",
      },
      fontFamily: {
        base: ["var(--font-base)", "Plus Jakarta Sans", "sans-serif"],
        mono: ["var(--font-mono)", "JetBrains Mono", "monospace"],
      },
      borderRadius: {
        md: "var(--radius-md, 12px)",
      },
      spacing: {
        md: "var(--spacing-md, 16px)",
      },
      boxShadow: {
        md: "var(--shadow-md, 0 4px 12px rgba(26,20,107,0.08))",
      },
      transitionDuration: {
        base: "var(--motion-base, 150ms)",
      },
    },
  },
  plugins: [],
};

export default config;
