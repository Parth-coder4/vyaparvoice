import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

describe("Design Tokens & Tailwind Configuration", () => {
  const tokensCssPath = path.resolve(__dirname, "../src/styles/tokens.css");
  const tailwindConfigPath = path.resolve(__dirname, "../tailwind.config.ts");
  const planStatePath = path.resolve(__dirname, "../../../plan_state.json");

  it("tokens.css exists and contains all required design tokens", () => {
    expect(fs.existsSync(tokensCssPath)).toBe(true);
    const cssContent = fs.readFileSync(tokensCssPath, "utf-8");

    // Colors from plan_state.json CONTRACTS v1.0 design_tokens
    expect(cssContent).toContain("--color-primary: #1a146b");
    expect(cssContent).toContain("--color-secondary: #006c49");
    expect(cssContent).toContain("--color-accent: #10b981");
    expect(cssContent).toContain("--color-medical: #0d9488");
    expect(cssContent).toContain("--color-electrical: #d97706");
    expect(cssContent).toContain("--color-error: #ba1a1a");
    expect(cssContent).toContain("--color-background: #f9f9ff");
    expect(cssContent).toContain("--color-surface: #ffffff");
    expect(cssContent).toContain("--color-text: #111c2d");

    // Fonts
    expect(cssContent).toContain("Plus Jakarta Sans");
    expect(cssContent).toContain("JetBrains Mono");

    // Radius, Spacing, Shadow, Motion
    expect(cssContent).toContain("--radius-md: 12px");
    expect(cssContent).toContain("--spacing-md: 16px");
    expect(cssContent).toContain("--shadow-md: 0 4px 12px rgba(26, 20, 107, 0.08)");
    expect(cssContent).toContain("--motion-base: 150ms");
  });

  it("tailwind.config.ts correctly extends theme with all token keys", () => {
    expect(fs.existsSync(tailwindConfigPath)).toBe(true);
    const twContent = fs.readFileSync(tailwindConfigPath, "utf-8");

    // Colors
    expect(twContent).toMatch(/primary:\s*["']var\(--color-primary/);
    expect(twContent).toMatch(/secondary:\s*["']var\(--color-secondary/);
    expect(twContent).toMatch(/accent:\s*["']var\(--color-accent/);
    expect(twContent).toMatch(/medical:\s*["']var\(--color-medical/);
    expect(twContent).toMatch(/electrical:\s*["']var\(--color-electrical/);
    expect(twContent).toMatch(/error:\s*["']var\(--color-error/);
    expect(twContent).toMatch(/background:\s*["']var\(--color-background/);
    expect(twContent).toMatch(/surface:\s*["']var\(--color-surface/);
    expect(twContent).toMatch(/text:\s*["']var\(--color-text/);

    // Fonts
    expect(twContent).toContain("Plus Jakarta Sans");
    expect(twContent).toContain("JetBrains Mono");

    // Radius & Spacing & Shadow
    expect(twContent).toContain("--radius-md");
    expect(twContent).toContain("--spacing-md");
    expect(twContent).toContain("--shadow-md");
  });

  it("plan_state.json design_tokens are completely accounted for", () => {
    expect(fs.existsSync(planStatePath)).toBe(true);
    const planRaw = fs.readFileSync(planStatePath, "utf-8");
    const lines = planRaw.trim().split("\n");
    let tokens: any = null;
    for (const l of lines) {
      try {
        const obj = JSON.parse(l);
        if (obj.data && obj.data.design_tokens) {
          tokens = obj.data.design_tokens;
          break;
        }
      } catch {
        // ignore
      }
    }

    expect(tokens).not.toBeNull();
    expect(tokens.color.primary).toBe("#1a146b");
    expect(tokens.color.secondary).toBe("#006c49");
    expect(tokens.color.accent).toBe("#10b981");
    expect(tokens.color.medical).toBe("#0d9488");
    expect(tokens.color.electrical).toBe("#d97706");
    expect(tokens.color.error).toBe("#ba1a1a");
    expect(tokens.color.background).toBe("#f9f9ff");
    expect(tokens.color.surface).toBe("#ffffff");
    expect(tokens.color.text).toBe("#111c2d");
  });
});
