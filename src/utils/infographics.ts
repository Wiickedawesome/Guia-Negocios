/**
 * Editorial visual system for GUIA DE NEGOCIOS blog articles.
 *
 * The prompt itself lives in `functions/src/blogContract.ts` (single source of
 * truth shared with the server blog machine). This module keeps the brand
 * colour tokens and re-exports the prompt for the editor copilot.
 */

export const BRAND_DESIGN_TOKENS = {
  primary: '#1B4E2B',     // Deep Forest Green (Main brand, authority, growth)
  accent: '#F0C850',      // Golden Yellow / Amber (Highlights, metrics, stats)
  dark: '#1A2E35',        // Slate Navy / Charcoal (Headings, dark cards, strong contrast)
  light: '#F2F7F4',       // Mint Soft White (Light cards, solution boxes)
  danger: '#D92D3C',      // Crimson Red (Risks, mistakes, wrong way, penalties)
  dangerBg: '#fef2f2',    // Light red card background
  dangerBorder: '#fecaca',// Red border
  textDark: '#1E2A2F',    // Deep charcoal body text
  textSlate: '#475569',   // Slate secondary text
  borderLight: '#e2e8f0'  // Clean border line
};

/**
 * The six on-brand hex values. Articles contain no HTML, so this is a guard
 * against hex codes and Tailwind colour classes being pasted into prose, not a
 * stylesheet for generated cards.
 */
export const BRAND_PALETTE = [
  BRAND_DESIGN_TOKENS.primary,
  BRAND_DESIGN_TOKENS.accent,
  BRAND_DESIGN_TOKENS.dark,
  BRAND_DESIGN_TOKENS.light,
  BRAND_DESIGN_TOKENS.textDark,
  BRAND_DESIGN_TOKENS.danger,
] as const;

export { getInfographicSystemPrompt } from '../../functions/src/blogContract';
