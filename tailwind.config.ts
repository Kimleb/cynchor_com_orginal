import type { Config } from "tailwindcss";
import { DESIGN_TOKENS } from "./src/lib/design-tokens";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        bg: DESIGN_TOKENS.colors.bg,
        surface: {
          DEFAULT: DESIGN_TOKENS.colors.surface,
          2: DESIGN_TOKENS.colors.surface2,
        },
        border: DESIGN_TOKENS.colors.border,
        text: {
          DEFAULT: DESIGN_TOKENS.colors.text,
        },
        muted: DESIGN_TOKENS.colors.muted,
        teal: {
          DEFAULT: DESIGN_TOKENS.colors.teal,
          400: DESIGN_TOKENS.colors.teal400,
          500: DESIGN_TOKENS.colors.teal,
          600: DESIGN_TOKENS.colors.teal600,
        },
        coral: {
          DEFAULT: DESIGN_TOKENS.colors.coral,
          500: DESIGN_TOKENS.colors.coral,
          600: DESIGN_TOKENS.colors.coral600,
        },
        danger: DESIGN_TOKENS.colors.red,
      },
      backgroundImage: {
        "brand-gradient": DESIGN_TOKENS.gradients.brand,
        "brand-gradient-h": DESIGN_TOKENS.gradients.brandH,
      },
      boxShadow: {
        "glow-teal": DESIGN_TOKENS.shadows.glowTeal,
        "glow-coral": DESIGN_TOKENS.shadows.glowCoral,
        "glow-combo": DESIGN_TOKENS.shadows.glowCombo,
      },
      fontFamily: {
        heading: ["var(--font-lexend)", "Outfit", "system-ui", "-apple-system", "sans-serif"],
        sans: ["var(--font-inter)", "system-ui", "-apple-system", "sans-serif"],
      },
      letterSpacing: {
        tightest: "-0.02em",
        widestlabel: "0.08em",
      },
    },
  },
  plugins: [],
};
export default config;
