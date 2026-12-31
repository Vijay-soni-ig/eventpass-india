import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./index.html", "./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "1.5rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      // Type scale from the ExhibitTix brand guidelines (section 04, Hierarchy).
      // Marketing pages use display/h1/h2; app screens use page-title for the H1 and subhead for card titles.
      fontSize: {
        display: ["3.5rem", { lineHeight: "3.875rem", letterSpacing: "-0.02em", fontWeight: "600" }], // 56/62
        h1: ["2.5rem", { lineHeight: "2.875rem", letterSpacing: "-0.02em", fontWeight: "600" }], // 40/46
        h2: ["1.75rem", { lineHeight: "2.125rem", letterSpacing: "-0.01em", fontWeight: "600" }], // 28/34
        "page-title": ["1.5rem", { lineHeight: "2rem", letterSpacing: "-0.01em", fontWeight: "600" }], // 24/32 app screens
        subhead: ["1.125rem", { lineHeight: "1.625rem", fontWeight: "500" }], // 18/26
        caption: ["0.8125rem", { lineHeight: "1.125rem" }], // 13/18
      },
      transitionDuration: {
        fast: "var(--duration-fast)",
        base: "var(--duration-base)",
        slow: "var(--duration-slow)",
      },
      transitionTimingFunction: {
        standard: "var(--ease-standard)",
        exit: "var(--ease-exit)",
      },
      fontFamily: {
        display: ['Poppins', 'Arial', 'sans-serif'],
        body: ['Inter', 'Arial', 'sans-serif'],
      },
      colors: {
        brand: {
          navy: "hsl(var(--brand-navy))",
          "navy-deep": "hsl(var(--brand-navy-deep))",
          blue: "hsl(var(--brand-blue))",
          cyan: "hsl(var(--brand-cyan))",
        },
        "on-brand": "hsl(var(--on-brand))",
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        emerald: {
          DEFAULT: "hsl(var(--emerald))",
          foreground: "hsl(var(--emerald-foreground))",
        },
        success: "hsl(var(--success))",
        warning: "hsl(var(--warning))",
        "success-ink": "hsl(var(--success-ink))",
        "warning-ink": "hsl(var(--warning-ink))",
        "destructive-ink": "hsl(var(--destructive-ink))",
        info: "hsl(var(--info))",
        "info-ink": "hsl(var(--info-ink))",
        tier: {
          1: "hsl(var(--tier-1) / <alpha-value>)",
          2: "hsl(var(--tier-2) / <alpha-value>)",
          3: "hsl(var(--tier-3) / <alpha-value>)",
          4: "hsl(var(--tier-4) / <alpha-value>)",
          5: "hsl(var(--tier-5) / <alpha-value>)",
          6: "hsl(var(--tier-6) / <alpha-value>)",
        },
        tile: {
          1: "hsl(var(--tile-1) / <alpha-value>)",
          2: "hsl(var(--tile-2) / <alpha-value>)",
          3: "hsl(var(--tile-3) / <alpha-value>)",
          4: "hsl(var(--tile-4) / <alpha-value>)",
          5: "hsl(var(--tile-5) / <alpha-value>)",
          6: "hsl(var(--tile-6) / <alpha-value>)",
        },
        sun: {
          DEFAULT: "hsl(var(--sun) / <alpha-value>)",
          shade: "hsl(var(--sun-shade))",
          soft: "hsl(var(--sun-soft))",
          foreground: "hsl(var(--on-sun))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xl: "calc(var(--radius) + 4px)",
        "2xl": "calc(var(--radius) + 8px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        pulse: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.5" },
        },
        "slide-up": {
          "0%": { transform: "translateY(10px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        "slide-down": {
          "0%": { transform: "translateY(-10px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        shimmer: "shimmer 2s infinite linear",
        pulse: "pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
        "slide-up": "slide-up var(--duration-slow) var(--ease-standard)",
        "slide-down": "slide-down var(--duration-slow) var(--ease-standard)",
      },
      boxShadow: {
        'xs': 'var(--shadow-xs)',
        'sm': 'var(--shadow-sm)',
        'md': 'var(--shadow-md)',
        'lg': 'var(--shadow-lg)',
        'xl': 'var(--shadow-xl)',
        'card': 'var(--shadow-md)',
        'card-hover': 'var(--shadow-lg)',
        'glow': 'var(--shadow-glow)',
        'accent': 'var(--shadow-accent)',
      },
    },
  },
  plugins: [
    // tailwindcss-animate is a CommonJS plugin; keep the runtime-compatible require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("tailwindcss-animate"),
    // Styles the text of the legal pages (`prose` in components/legal/LegalPage): bullets, spacing and links.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("@tailwindcss/typography"),
    // `sideways:` a phone held sideways: wide enough for two things side by side, with no height to stack them.
    ({ addVariant }) => addVariant("sideways", "@media (min-width: 600px) and (max-width: 1279px) and (max-height: 500px)"),
    // `short:` a phone held sideways, or a page zoomed in to 400%: nothing may stay at the top and take what is left.
    ({ addVariant }) => addVariant("short", "@media (max-height: 500px)"),
    // `roomy:` high enough for a card at the bottom of the screen and the part of a map it is about above it.
    ({ addVariant }) => addVariant("roomy", "@media (min-height: 600px), (min-width: 1024px) and (min-height: 560px)"),
  ],
} satisfies Config;
