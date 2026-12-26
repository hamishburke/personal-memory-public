/**
 * The identity shared by the two pages served without the dashboard's assets:
 * sign-in and token review. Their CSP allows no external file, so the type falls back
 * to a system face. The website (site/) and dashboard use the same colours.
 */
export const MARK =
  '<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="4" width="28" height="14" rx="5" fill="#fff"/><circle cx="6.5" cy="25" r="3.6" fill="#fff"/><circle cx="16" cy="25" r="3.6" fill="#fff"/><circle cx="25.5" cy="25" r="3.6" fill="#ffdcd4"/></svg>';

export const BRAND_STYLE = `
:root { color-scheme: light dark; --bg:#edf2ee; --surface:#fff; --fg:#10261d; --muted:#4a6056; --line:#cfdbd3; --accent:#143b31; --on-accent:#fff; --slab:#143b31; --slab-muted:#c3d8ce; --pink:#ffdcd4; --pink-muted:#6b4036; }
@media (prefers-color-scheme: dark) { :root { --bg:#07140f; --surface:#14302a; --fg:#eaf2ed; --muted:#a9bfb4; --line:#2d5146; --accent:#a9dcc5; --on-accent:#10261d; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 12px; background: var(--bg); color: var(--fg); font: 17px/1.5 "Schibsted Grotesk", "Helvetica Neue", Arial, sans-serif; -webkit-text-size-adjust: 100%; }
h1 { margin: 0; font-size: clamp(38px, 6vw, 64px); line-height: 1; letter-spacing: -0.034em; text-wrap: balance; }
header { padding: 28px clamp(20px, 5vw, 48px) 36px; border-radius: 32px; background: var(--slab); color: #fff; }
.brand { display: flex; align-items: center; gap: 12px; margin: 0 0 44px; font-size: 20px; font-weight: 700; letter-spacing: -0.01em; }
button { min-height: 48px; padding: 0 26px; border: 1.5px solid transparent; border-radius: 999px; background: var(--accent); color: var(--on-accent); font: inherit; font-weight: 600; cursor: pointer; }
button:disabled { opacity: .55; cursor: default; }
header button { background: #fff; color: var(--slab); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; }
header :focus-visible { outline-color: #fff; }
`;

const STACKS = ['bbbooovvv', 'bbooov', 'bboovvvy', 'boov', 'bbov', 'bo'];
const DOT: Record<string, string> = { b: '#7cc8ff', o: '#ff9a62', v: '#b9a2ff', y: '#ffd84d' };
/** The dashboard's dots, as a picture. Drawn from the constant above, so it says nothing about what's stored. */
export const DOTS = `<svg class="dots" viewBox="0 0 306 66" aria-hidden="true">${STACKS.map((stack, s) =>
  [...stack].map((d, i) => `<circle cx="${s * 54 + 8 + (i % 3) * 16}" cy="${58 - Math.floor(i / 3) * 16}" r="6.5" fill="${DOT[d]}" style="animation-delay:${(s + i) * 45}ms"/>`).join('')).join('')}</svg>`;
export const DOTS_STYLE = `
.dots { display: block; width: min(306px, 100%); margin-top: 36px; overflow: visible; }
@media (prefers-reduced-motion: no-preference) { .dots circle { animation: drop .55s cubic-bezier(.3,1.35,.5,1) backwards; } @keyframes drop { from { opacity: 0; transform: translateY(-90px); } } }
`;
