import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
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
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        ui: {
          card: "rgb(var(--ui-card) / <alpha-value>)",
          subtle: "rgb(var(--ui-subtle) / <alpha-value>)",
          image: "rgb(var(--ui-image) / <alpha-value>)",
          border: "rgb(var(--ui-border) / <alpha-value>)",
          divider: "rgb(var(--ui-divider) / <alpha-value>)",
          ink: "rgb(var(--ui-ink) / <alpha-value>)",
          body: "rgb(var(--ui-body) / <alpha-value>)",
          muted: "rgb(var(--ui-muted) / <alpha-value>)",
          accent: "rgb(var(--ui-accent) / <alpha-value>)",
          "accent-hover": "rgb(var(--ui-accent-hover) / <alpha-value>)",
          "accent-ink": "rgb(var(--ui-accent-ink) / <alpha-value>)",
          "accent-soft": "rgb(var(--ui-accent-soft) / <alpha-value>)",
          "accent-soft-ink": "rgb(var(--ui-accent-soft-ink) / <alpha-value>)",
          "accent-soft-border": "rgb(var(--ui-accent-soft-border) / <alpha-value>)",
          "accent-highlight": "rgb(var(--ui-accent-highlight) / <alpha-value>)",
          nav: "rgb(var(--ui-nav) / <alpha-value>)",
          "nav-border": "rgb(var(--ui-nav-border) / <alpha-value>)",
          "nav-ink": "rgb(var(--ui-nav-ink) / <alpha-value>)",
          "nav-muted": "rgb(var(--ui-nav-muted) / <alpha-value>)",
          "nav-surface": "rgb(var(--ui-nav-surface) / <alpha-value>)",
          "nav-surface-border": "rgb(var(--ui-nav-surface-border) / <alpha-value>)",
          sidebar: "rgb(var(--ui-sidebar) / <alpha-value>)",
          "sidebar-border": "rgb(var(--ui-sidebar-border) / <alpha-value>)",
          "sidebar-ink": "rgb(var(--ui-sidebar-ink) / <alpha-value>)",
          "sidebar-muted": "rgb(var(--ui-sidebar-muted) / <alpha-value>)",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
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
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
