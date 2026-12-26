import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { esc, icon, layout, ORIGIN, REPO } from './site-layout.ts';

export { ORIGIN };
const ROOT = resolve(import.meta.dirname, '..');
const SOURCE = join(ROOT, 'site-src', 'docs');
const SITE = join(ROOT, 'site');

/** Sidebar and index order. Every article names one of these. */
export const GROUPS = ['Get started', 'Connect your apps', 'Bring data in', 'Look after your store', 'Compare and evaluate', 'About'] as const;

const LOOK: Record<(typeof GROUPS)[number], [colour: string, icon: string]> = {
  'Get started': ['', 'arrow'], 'Connect your apps': ['violet', 'terminal'], 'Bring data in': ['lime', 'heart'],
  'Look after your store': ['teal', 'shield'], 'Compare and evaluate': ['yellow', 'search'], About: ['blue', 'person'],
};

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

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const pagePath = (slug: string) => `/docs/${slug}.html`;

function directory(all: Article[], current: Article) {
  const groups = GROUPS.map((group) => {
    const items = all
      .filter((a) => a.group === group)
      .map((a) => `<li><a href="${pagePath(a.slug)}"${a.slug === current.slug ? ' aria-current="page"' : ''}>${esc(a.title)}</a></li>`)
      .join('\n');
    return `<h2>${esc(group)}</h2><ul>${items}</ul>`;
  }).join('\n');
  return `<nav class="doc-nav" aria-label="Guides">
<a class="doc-home" href="/docs/index.html">${icon('book')} All guides</a>
<button class="guide-toggle" aria-controls="guide-list" aria-expanded="false" hidden>Browse guides ${icon('down')}</button>
<div id="guide-list">${groups}</div>
</nav>`;
}

const website = { '@type': 'WebSite', '@id': ORIGIN + '/#site', name: 'Personal Memory', url: ORIGIN + '/' };
const software = {
  '@type': 'SoftwareSourceCode', '@id': ORIGIN + '/#software',
  name: 'Personal Memory', url: ORIGIN + '/', codeRepository: REPO,
  license: REPO + '/blob/main/LICENSE', programmingLanguage: 'TypeScript',
  description: 'An open-source MCP server for one person to share approved facts, notes and health summaries across AI apps.',
};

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
      isPartOf: website,
      about: { '@id': software['@id'], '@type': software['@type'], name: software.name, url: software.url },
      url: ORIGIN + path,
      image: ORIGIN + '/social.png',
      articleSection: a.group,
      mainEntityOfPage: ORIGIN + path,
    },
    breadcrumbs([['Personal Memory', '/'], ['Docs', '/docs/index.html'], [a.title, path]]),
  ];
  const next = all[all.findIndex((other) => other.slug === a.slug) + 1];
  const links = [...a.body.matchAll(/<h2 id="([^"]+)">(.+?)<\/h2>/g)]
    .map(([, id, title]) => `<li><a href="#${id}">${title}</a></li>`);
  const sections = links.length > 1
    ? `<nav class="contents" aria-labelledby="on-page"><h2 id="on-page">On this page</h2><ul>${links.join('\n')}</ul></nav>` : '';
  return layout({ title: a.pageTitle ?? `${a.title} · Personal Memory`, description: a.description, path, article: true, jsonLd },
    `<div class="hero"><div class="inner">
    <p class="crumbs"><a href="/docs/index.html">Docs</a> <span aria-hidden="true">/</span> ${esc(a.group)}</p>
    <h1>${esc(a.title)}</h1>
    <p class="lede">${esc(a.description)}</p>
</div></div>
<div class="wrap doc-layout">
${directory(all, a)}
<main id="main" tabindex="-1" class="doc">
  <article>
${a.body}
  </article>
  <p class="doc-meta">By <a href="${author.url}">${author.name}</a> · Checked against the code on <time datetime="${a.updated}">${longDate(a.updated)}</time>. <a href="${REPO}/issues">Report an issue</a></p>
  <a class="next-guide" href="${next ? pagePath(next.slug) : '/docs/index.html'}"><span>${next ? 'Next guide' : 'Back to'}<strong>${next ? esc(next.title) : 'All guides'}</strong></span> ${icon('arrow')}</a>
</main>
${sections}
</div>`);
}

export const INDEX = {
  title: 'Personal Memory docs · MCP setup, integrations and privacy',
  description: 'Try Personal Memory locally, set up your AWS account, connect your AI apps, add notes and health data, and learn how to review facts and look after your store.',
};

const groupId = (group: string) => group.toLowerCase().replace(/[^a-z]+/g, '-');

export function renderIndex(all: Article[]) {
  const path = '/docs/index.html';
  const groups = GROUPS.map((group) => {
    const items = all.filter((a) => a.group === group)
      .map((a) => `<li><a href="${pagePath(a.slug)}"><span><strong>${esc(a.title)}</strong>${esc(a.description)}</span></a></li>`)
      .join('\n');
    const id = groupId(group);
    return `<section class="doc-group card" aria-labelledby="${id}"><div class="doc-group-head"><span class="dot ${LOOK[group][0]}">${icon(LOOK[group][1])}</span><h2 id="${id}">${esc(group)}</h2></div><ul>\n${items}\n</ul></section>`;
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
  const nav = GROUPS.map(group => `<li><a class="button" href="#${groupId(group)}">${esc(group)}</a></li>`).join('\n');
  return layout({ ...INDEX, path, jsonLd }, `<main id="main" tabindex="-1">
  <div class="hero"><div class="inner guides-title">
    <h1>Documentation</h1>
    <div class="doc-filter" hidden>
      <label for="guide-filter">${icon('search')}<span class="sr-only">Filter guides by title or description</span></label>
      <input id="guide-filter" type="search" placeholder="Filter guides…" autocomplete="off">
      <p role="status" id="guide-count"></p>
    </div>
    <nav class="jump" aria-label="Guide categories"><ul>${nav}</ul></nav>
  </div></div>
  <div class="wrap">
    <div class="doc-index">${groups}
      <p class="no-results" hidden>No matching guides. <button type="button" class="text-button">Clear the filter</button></p>
    </div>
  </div>
</main>`);
}

const PAGES = [
  {
    path: '/',
    title: 'Personal Memory · Self-hosted AI memory for Claude and ChatGPT',
    jsonLd: [{ '@context': 'https://schema.org', '@graph': [
      website, { ...software, author },
      { '@type': 'WebPage', '@id': ORIGIN + '/#page', url: ORIGIN + '/', name: 'Personal Memory',
        isPartOf: { '@id': website['@id'] }, mainEntity: { '@id': software['@id'] } },
    ] }],
    description: 'Approve facts once for Claude and ChatGPT. Run this open-source MCP server locally with keyword search or on your own AWS account with hybrid search.',
  },
  {
    path: '/setup.html',
    title: 'Set up your AI memory server on AWS · Personal Memory',
    description: 'Run Personal Memory in your AWS account. Check what you need, copy the setup prompt for your coding assistant or follow the manual guide.',
  },
  {
    path: '/build.html',
    title: 'Build a custom data importer for Personal Memory · MCP and AWS',
    description: 'Connect your own notes, highlights, exports or sensors to Personal Memory. Try a capture request or adapt a prompt to build and test an importer.',
  },
  {
    path: '/404.html',
    title: 'Page not found · Personal Memory',
    description: 'The requested page could not be found. Return to Personal Memory or browse the setup and connection guides.',
  },
];

const TOP_PAGES = PAGES.map((page) => page.path).filter((path) => path !== '/404.html');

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

> Personal Memory is an open-source MCP server for one person, run locally or in your own AWS account. Connected MCP apps can look up facts, suggest changes, search shared notes and query health summaries and workouts. Only the owner approves facts. Local fact search uses keywords. AWS hybrid search combines sparse keyword scoring with dense English embeddings inside the MCP Lambda. Raw inputs and fact history are append-only. AGPL-3.0.

- [Home page](${ORIGIN}/): what it is
- [Set it up](${ORIGIN}/setup.html): the short version
- [Build a source](${ORIGIN}/build.html): examples and a dry run
- [Source code](${REPO})

${groups}
`;
}

export function buildAll(articles = loadArticles()): Map<string, string> {
  const files = new Map<string, string>();
  for (const page of PAGES) {
    const file = page.path === '/' ? 'index.html' : page.path.slice(1);
    const main = readFileSync(join(ROOT, 'site-src', file), 'utf8').trim();
    files.set(file, layout(page, main));
  }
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
