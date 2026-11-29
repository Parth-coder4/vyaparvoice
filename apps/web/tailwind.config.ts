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
        secondary: "var(--color-secondary, #006c49)",
        accent: "var(--color-accent, #10b981)",
        medical: "var(--color-medical, #0d9488)",
        electrical: "var(--color-electrical, #d97706)",
        error: "var(--color-error, #ba1a1a)",
        background: "var(--color-background, #f9f9ff)",
        surface: "var(--color-surface, #ffffff)",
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
