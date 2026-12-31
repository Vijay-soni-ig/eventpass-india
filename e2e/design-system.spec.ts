import { test, expect } from "@playwright/test";

test.describe("ExhibitTix design system visual contract", () => {
  test("public surface resolves the canonical light-theme tokens", async ({ page }) => {
    await page.goto("/");

    const tokens = await page.evaluate(() => {
      const styles = getComputedStyle(document.documentElement);
      const body = getComputedStyle(document.body);

      return {
        background: styles.getPropertyValue("--background").trim(),
        foreground: styles.getPropertyValue("--foreground").trim(),
        primary: styles.getPropertyValue("--primary").trim(),
        brandNavy: styles.getPropertyValue("--brand-navy").trim(),
        brandBlue: styles.getPropertyValue("--brand-blue").trim(),
        brandCyan: styles.getPropertyValue("--brand-cyan").trim(),
        bodyFont: body.fontFamily,
        headingFont: styles.getPropertyValue("--font-display").trim(),
      };
    });

    expect(tokens.background).toBe("240 20% 99%");
    expect(tokens.foreground).toBe("215 79% 16%");
    expect(tokens.primary).toBe("212 98% 42%");
    expect(tokens.brandNavy).toBe("215 79% 16%");
    expect(tokens.brandBlue).toBe("212 98% 49%");
    expect(tokens.brandCyan).toBe("196 88% 49%");
    expect(tokens.bodyFont).toContain("Inter");
    expect(tokens.headingFont).toContain("Poppins");
  });

  test("dark mode preserves the canonical semantic roles", async ({ page }) => {
    await page.goto("/");

    const tokens = await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      const styles = getComputedStyle(document.documentElement);
      return {
        background: styles.getPropertyValue("--background").trim(),
        foreground: styles.getPropertyValue("--foreground").trim(),
        card: styles.getPropertyValue("--card").trim(),
        primary: styles.getPropertyValue("--primary").trim(),
        mutedForeground: styles.getPropertyValue("--muted-foreground").trim(),
        border: styles.getPropertyValue("--border").trim(),
      };
    });

    expect(tokens.background).toBe("216 80% 14%");
    expect(tokens.foreground).toBe("210 20% 98%");
    expect(tokens.card).toBe("215 79% 16%");
    expect(tokens.primary).toBe("212 98% 58%");
    expect(tokens.mutedForeground).toBe("210 8% 78%");
    expect(tokens.border).toBe("215 55% 26%");
  });

  test("organizer call to action is a white button on the navy band, like the one on the banner", async ({ page }) => {
    await page.goto("/");

    const cta = page.getByRole("link", { name: "Explore for organizers" });
    await expect(cta).toBeVisible();

    const backgroundColor = await cta.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(backgroundColor).toBe("rgb(255, 255, 255)");
  });

  for (const path of ["/how-exhibitions-work"]) {
    test(`dark-mode hero text on ${path} stays white on the navy brand surface`, async ({ page }) => {
      await page.addInitScript(() => {
        try { window.localStorage.setItem("exhibittix-public-theme-v2", "dark"); } catch { /* storage may be blocked */ }
      });
      await page.goto(path);
      await expect(page.locator("html")).toHaveClass(/dark/);

      const hero = page.locator(".gradient-hero").first();
      await expect(hero).toBeVisible();
      const heading = hero.locator("h1, h2").first();
      await expect(heading).toBeVisible();
      // --on-brand is white in both themes; primary-foreground and card turn navy in dark mode,
      // which made this text disappear into the navy hero (UX review P1 #1).
      await expect(heading).toHaveCSS("color", "rgb(255, 255, 255)");
    });
  }

  test("dark-mode call-to-action text on the homepage stays white on the navy brand surface", async ({ page }) => {
    await page.addInitScript(() => {
      try { window.localStorage.setItem("exhibittix-public-theme-v2", "dark"); } catch { /* storage may be blocked */ }
    });
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/dark/);
    const heading = page.getByRole("heading", { name: "Got an event? Fill the hall." });
    await heading.scrollIntoViewIfNeeded();
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS("color", "rgb(255, 255, 255)");
  });

  // The events pages no longer sit on a navy hero; their heading must still read against the dark page.
  for (const path of ["/events", "/exhibitions"]) {
    test(`dark-mode heading on ${path} is readable against the page`, async ({ page }) => {
      await page.addInitScript(() => {
        try { window.localStorage.setItem("exhibittix-public-theme-v2", "dark"); } catch { /* storage may be blocked */ }
      });
      await page.goto(path);
      await expect(page.locator("html")).toHaveClass(/dark/);

      const heading = page.getByRole("heading", { level: 1, name: "Find events worth attending" });
      await expect(heading).toBeVisible();
      const [text, background] = await heading.evaluate((element) => {
        const body = getComputedStyle(document.body).backgroundColor;
        return [getComputedStyle(element).color, body];
      });
      const lightness = (rgb: string) => {
        const [r, g, b] = (rgb.match(/\d+/g) ?? ["0", "0", "0"]).map(Number);
        return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      };
      // Light text on a dark page: clearly different lightness, text lighter.
      expect(lightness(text)).toBeGreaterThan(lightness(background) + 0.4);
    });
  }
});
