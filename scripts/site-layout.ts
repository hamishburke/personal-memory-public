export const ORIGIN = 'https://memory.hamishburke.com';
export const REPO = 'https://github.com/hamishburke/personal-memory-public';
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Page {
  title: string;
  description: string;
  path: string;
  article?: boolean;
  jsonLd?: unknown[];
}

export const icon = (name: string) => `<svg class="icon" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`;

function masthead(path: string) {
  const pages = [
    ['/', 'Overview'],
    ['/setup.html', 'Set up'],
    ['/build.html', 'Add a source'],
    ['/docs/index.html', 'Docs'],
  ] as const;
  const links = pages.map(([href, label]) => {
    const current = path === href ? 'page' : href === '/docs/index.html' && path.startsWith('/docs/') ? 'location' : '';
    return `<a href="${href}"${current ? ` aria-current="${current}"` : ''}>${label}</a>`;
  });
  return `<a class="skip" href="#main">Skip to content</a>
<header class="masthead" id="top"><div class="inner">
  <a class="brand" href="/"><svg width="30" height="30" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><rect x="2" y="4" width="28" height="14" rx="5"/><circle cx="6.5" cy="25" r="3.6"/><circle cx="16" cy="25" r="3.6"/><circle cx="25.5" cy="25" r="3.6"/></svg>Personal Memory</a>
  <button type="button" class="menu-toggle" aria-controls="navigation" aria-expanded="false" hidden>Menu<span aria-hidden="true"></span></button>
  <nav id="navigation" aria-label="Main">
    ${links.join('\n    ')}
    <a class="github" href="${REPO}"><img src="/logos/github.svg" width="18" height="18" alt="">GitHub ${icon('external')}</a>
  </nav>
</div></header>`;
}

const footer = `<footer class="site-footer wrap">
  <nav aria-label="Project">
    <a href="/docs/why-i-built-this.html">Why I built this</a>
    <a href="/docs/try-it-locally.html">Run locally</a>
    <a href="${REPO}/blob/main/LICENSE">AGPL 3.0 licence</a>
    <a href="${REPO}/issues">Report an issue</a>
  </nav>
  <picture><source srcset="/logos/powered-by-aws-white.png" media="(prefers-color-scheme: dark)"><img src="/logos/powered-by-aws.png" width="80" height="29" alt="Powered by AWS"></picture>
  <small>Apple Health and Shortcuts are trademarks of Apple Inc. Other names and logos belong to their owners. Personal Memory isn’t affiliated with any of them.</small>
</footer>`;

export function layout({ title, description, path, article, jsonLd = [] }: Page, main: string) {
  const docs = path.startsWith('/docs/');
  const url = ORIGIN + path;
  const sharing = path === '/404.html' ? '<meta name="robots" content="noindex">' :
    `<meta name="robots" content="max-image-preview:large">
<meta property="og:type" content="${article ? 'article' : 'website'}">
<meta property="og:site_name" content="Personal Memory">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${ORIGIN}/social.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Personal Memory. One memory for the AI apps you use. Coloured dots, one for each approved fact, are stacked by topic on dark green.">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${url}">`;
  const styles = docs ? '<link rel="stylesheet" href="/docs/docs.css">' : '<link rel="stylesheet" href="/pages.css">';
  const data = jsonLd.map((d) => `<script type="application/ld+json">${JSON.stringify(d).replace(/</g, '\\u003c')}</script>`);
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#143b31">
${sharing}
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;600;700&amp;display=swap">
<link rel="stylesheet" href="/styles.css">
${styles}
<script src="/site.js" defer></script>${data.length ? '\n' + data.join('\n') : ''}
</head>
<body>
${masthead(path)}
${main}
${footer}
</body>
</html>
`;
}
