/**
 * The identity shared by the two pages served without the dashboard's assets:
 * sign-in and token review. Their CSP allows no external file, so the type falls back
 * to a system face. The website (site/) and dashboard use the same colours.
 */
export const MARK =
  '<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="4" width="28" height="14" rx="5" fill="#fff"/><circle cx="6.5" cy="25" r="3.6" fill="#fff"/><circle cx="16" cy="25" r="3.6" fill="#fff"/><circle cx="25.5" cy="25" r="3.6" fill="#ffc2d4"/></svg>';

export const BRAND_STYLE = `
:root { color-scheme: light dark; --bg:#edf2ee; --surface:#fff; --fg:#10261d; --muted:#4a6056; --line:#cfdbd3; --accent:#0e4634; --on-accent:#fff; --slab:#0e4634; --slab-muted:#c3dacf; --pink:#ffc2d4; --pink-muted:#653647; }
@media (prefers-color-scheme: dark) { :root { --bg:#0a1511; --surface:#12221b; --fg:#eaf2ed; --muted:#a9bfb4; --line:#2c4338; --accent:#a9dcc5; --on-accent:#10261d; } }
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
