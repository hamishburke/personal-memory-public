/**
 * Builds the docs section of the public website from site-src/docs/*.html.
 *
 * Each source file starts with an HTML comment holding JSON metadata, then the
 * article body. This writes finished pages to site/docs/, plus sitemap.xml,
 * robots.txt and llms.txt at the site root. The output is committed, so the
 * site itself still has no build step: the deploy workflow uploads site/ as is.
 *
 *   npm run build:docs            write the files
 *   npm run build:docs -- --check exit 1 if a committed file is out of date
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ORIGIN = 'https://memory.hamishburke.com';
const ROOT = resolve(import.meta.dirname, '..');
const SOURCE = join(ROOT, 'site-src', 'docs');
const SITE = join(ROOT, 'site');
const REPO = 'https://github.com/hamishburke/personal-memory-public';

/** Sidebar and index order. Every article names one of these. */
export const GROUPS = ['Get started', 'Connect your apps', 'Bring data in', 'Look after your store', 'About'] as const;

export interface Article {
  slug: string;
  title: string;
  /** Used for <title> when the heading is too long for search results. */
  pageTitle?: string;
  description: string;
  group: (typeof GROUPS)[number];
  order: number;
  /** YYYY-MM-DD: when the article was last checked against the code. */
  updated: string;
  body: string;
}

const META = /^<!--\s*(\{[\s\S]*?\})\s*-->\s*/;

export function loadArticles(dir = SOURCE): Article[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.html'))
    .map((file) => {
      const text = readFileSync(join(dir, file), 'utf8');
      const match = text.match(META);
      if (!match?.[1]) throw new Error(`${file}: missing the JSON metadata comment`);
      const meta = JSON.parse(match[1]) as Omit<Article, 'slug' | 'body'>;
      if (!GROUPS.includes(meta.group)) throw new Error(`${file}: unknown group "${meta.group}"`);
      return { ...meta, slug: file.replace(/\.html$/, ''), body: text.slice(match[0].length).trim() };
    })
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.order - b.order);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON inside a script element: stop "</script>" from closing it early. */
const ld = (data: unknown) => JSON.stringify(data, null, 0).replace(/</g, '\\u003c');

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const pagePath = (slug: string) => `/docs/${slug}.html`;

function head(opts: { title: string; description: string; path: string; type: 'article' | 'website'; jsonLd: unknown[] }) {
  const url = ORIGIN + opts.path;
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<meta name="description" content="${esc(opts.description)}">
<meta name="theme-color" content="#0E4634">
<meta property="og:type" content="${opts.type}">
<meta property="og:site_name" content="Personal Memory">
<meta property="og:title" content="${esc(opts.title)}">
<meta property="og:description" content="${esc(opts.description)}">
<meta property="og:image" content="${ORIGIN}/social.png">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${url}">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&amp;display=swap">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/docs/docs.css">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
${opts.jsonLd.map((d) => `<script type="application/ld+json">${ld(d)}</script>`).join('\n')}
</head>`;
}

function header(crumb: string | null, title: string, lede: string) {
  const crumbs = crumb
    ? `<p class="crumbs"><a href="/docs/index.html">Docs</a> <span aria-hidden="true">/</span> ${esc(crumb)}</p>`
    : '';
  return `<body>
<a class="skip" href="#main">Skip to content</a>
<header class="slab doc-head">
  <div class="inner">
    <div class="top"><a class="brand" href="/"><img src="/mark.svg" width="32" height="32" alt="">Personal Memory</a>
      <nav aria-label="Site"><a href="/docs/index.html">Docs</a><a href="/setup.html">Set it up</a><a href="${REPO}">GitHub</a></nav>
    </div>
    <div class="doc-title">${crumbs}<h1>${esc(title)}</h1><p class="lede">${esc(lede)}</p></div>
  </div>
</header>`;
}

function sidebar(articles: Article[], current: string | null) {
  const groups = GROUPS.map((group) => {
    const items = articles
      .filter((a) => a.group === group)
      .map((a) => `<li><a href="${pagePath(a.slug)}"${a.slug === current ? ' aria-current="page"' : ''}>${esc(a.title)}</a></li>`)
      .join('');
    return `<h2>${esc(group)}</h2><ul>${items}</ul>`;
  }).join('\n');
  return `<nav class="doc-nav" aria-label="Docs">
<a class="doc-home" href="/docs/index.html"${current === null ? ' aria-current="page"' : ''}>All docs</a>
${groups}
</nav>`;
}

const FOOTER = `<footer class="wrap small-foot"><img class="aws" src="/logos/powered-by-aws.png" width="200" height="72" alt="Powered by AWS"><p>Open source under the AGPL 3.0 licence. Apple Health and Shortcuts are trademarks of Apple Inc. Other names and logos belong to their owners. Personal Memory isn’t affiliated with any of them.</p></footer>
</body>
</html>
`;

const author = { '@type': 'Person', name: 'Hamish Burke', url: 'https://github.com/hamishburke' };

function breadcrumbs(items: [string, string][]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: ORIGIN + path })),
  };
}

export function renderArticle(a: Article, all: Article[]) {
  const path = pagePath(a.slug);
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: a.title,
      description: a.description,
      dateModified: a.updated,
      inLanguage: 'en-GB',
      author,
      isPartOf: { '@type': 'WebSite', name: 'Personal Memory', url: ORIGIN + '/' },
      mainEntityOfPage: ORIGIN + path,
    },
    breadcrumbs([['Personal Memory', '/'], ['Docs', '/docs/index.html'], [a.title, path]]),
  ];
  return `${head({ title: a.pageTitle ?? `${a.title}: Personal Memory`, description: a.description, path, type: 'article', jsonLd })}
${header(a.group, a.title, a.description)}
<div class="wrap doc-layout">
${sidebar(all, a.slug)}
<main id="main" tabindex="-1" class="doc">
<article>
${a.body}
</article>
<p class="doc-meta">Checked against the code on ${longDate(a.updated)}. Something wrong or out of date? <a href="${REPO}/issues">Open an issue on GitHub</a>.</p>
</main>
</div>
${FOOTER}`;
}

export const INDEX = {
  title: 'Personal Memory docs',
  description:
    'How to set up Personal Memory, connect Claude, ChatGPT and other MCP apps, bring in Apple Health and your own data, and look after your store.',
};

export function renderIndex(all: Article[]) {
  const path = '/docs/index.html';
  const groups = GROUPS.map((group) => {
    const cards = all
      .filter((a) => a.group === group)
      .map((a) => `<li><a class="card doc-card" href="${pagePath(a.slug)}"><strong>${esc(a.title)}</strong><span class="muted">${esc(a.description)}</span></a></li>`)
      .join('\n');
    const id = group.toLowerCase().replace(/[^a-z]+/g, '-');
    return `<section class="doc-group" aria-labelledby="${id}"><h2 id="${id}">${esc(group)}</h2><ul class="doc-cards">\n${cards}\n</ul></section>`;
  }).join('\n');
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: INDEX.title,
      description: INDEX.description,
      inLanguage: 'en-GB',
      url: ORIGIN + path,
      hasPart: all.map((a) => ({ '@type': 'TechArticle', headline: a.title, url: ORIGIN + pagePath(a.slug) })),
    },
    breadcrumbs([['Personal Memory', '/'], ['Docs', path]]),
  ];
  return `${head({ title: INDEX.title, description: INDEX.description, path, type: 'website', jsonLd })}
${header(null, 'How it works, and how to use it', 'One article for each part of Personal Memory, with the steps to set it up and what to do when it doesn’t work.')}
<div class="wrap doc-layout">
${sidebar(all, null)}
<main id="main" tabindex="-1" class="doc doc-index">
${groups}
</main>
</div>
${FOOTER}`;
}

/** The site's own pages that belong in the sitemap, beside the docs. */
const TOP_PAGES = ['/', '/setup.html', '/build.html'];

export function renderSitemap(all: Article[]) {
  const newest = all.map((a) => a.updated).sort().at(-1);
  const urls: { loc: string; lastmod?: string }[] = [
    ...TOP_PAGES.map((p) => ({ loc: ORIGIN + p })),
    { loc: ORIGIN + '/docs/index.html', lastmod: newest },
    ...all.map((a) => ({ loc: ORIGIN + pagePath(a.slug), lastmod: a.updated })),
  ];
  const body = urls
    .map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export const renderRobots = () => `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;

/** A plain list for AI answer engines that read /llms.txt (llmstxt.org). */
export function renderLlms(all: Article[]) {
  const groups = GROUPS.map((group) => {
    const lines = all
      .filter((a) => a.group === group)
      .map((a) => `- [${a.title}](${ORIGIN}${pagePath(a.slug)}): ${a.description}`)
      .join('\n');
    return `## ${group}\n\n${lines}`;
  }).join('\n\n');
  return `# Personal Memory

> A personal memory store that runs in your own AWS account. AI apps such as Claude and ChatGPT read it over MCP and can suggest facts; only the owner approves them. Raw data (health readings, notes, transcripts) is kept write-once, and everything else is rebuilt from it. Open source under AGPL-3.0.

- [Home page](${ORIGIN}/): what it is
- [Set it up](${ORIGIN}/setup.html): the short version
- [Source code](${REPO})

${groups}
`;
}

export function buildAll(articles = loadArticles()): Map<string, string> {
  const files = new Map<string, string>();
  files.set('docs/index.html', renderIndex(articles));
  for (const a of articles) files.set(`docs/${a.slug}.html`, renderArticle(a, articles));
  files.set('sitemap.xml', renderSitemap(articles));
  files.set('robots.txt', renderRobots());
  files.set('llms.txt', renderLlms(articles));
  return files;
}

/** Files under site/ whose committed content differs from a fresh build. */
export function staleFiles(files = buildAll()): string[] {
  return [...files].filter(([rel, content]) => {
    const path = join(SITE, rel);
    return !existsSync(path) || readFileSync(path, 'utf8') !== content;
  }).map(([rel]) => rel);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = buildAll();
  if (process.argv.includes('--check')) {
    const stale = staleFiles(files);
    if (stale.length) {
      console.error(`Out of date: ${stale.join(', ')}. Run npm run build:docs and commit the result.`);
      process.exit(1);
    }
    console.log(`${files.size} files up to date`);
  } else {
    mkdirSync(join(SITE, 'docs'), { recursive: true });
    for (const [rel, content] of files) writeFileSync(join(SITE, rel), content);
    console.log(`Wrote ${files.size} files to site/`);
  }
}
