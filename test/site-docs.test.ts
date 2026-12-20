import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ORIGIN, buildAll, loadArticles, pagePath, staleFiles } from '../scripts/build-docs.ts';

// The docs section of the public website: site/docs/, built from site-src/docs/.
const SITE = resolve(import.meta.dirname, '..', 'site');
const articles = loadArticles();
const read = (rel: string) => readFileSync(join(SITE, rel), 'utf8');

function htmlFiles(dir = SITE, prefix = ''): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) return htmlFiles(dir, rel);
    return e.name.endsWith('.html') ? [rel] : [];
  });
}

const docsPages = ['docs/index.html', ...articles.map((a) => pagePath(a.slug).slice(1))];
const attr = (html: string, re: RegExp) => html.match(re)?.[1];

describe('docs pages', () => {
  it('are up to date with their sources (run npm run build:docs)', () => {
    expect(staleFiles(buildAll(articles))).toEqual([]);
  });

  it('have a unique title, a description sized for search results and a matching canonical address', () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const page of docsPages) {
      const html = read(page);
      const title = attr(html, /<title>([^<]*)<\/title>/);
      const description = attr(html, /<meta name="description" content="([^"]*)">/);
      expect(title, page).toBeTruthy();
      expect(title!.length, `${page} title: ${title}`).toBeLessThanOrEqual(70);
      expect(description!.length, `${page} description`).toBeGreaterThanOrEqual(70);
      expect(description!.length, `${page} description`).toBeLessThanOrEqual(165);
      expect(titles.has(title!), `${page} repeats a title`).toBe(false);
      expect(descriptions.has(description!), `${page} repeats a description`).toBe(false);
      titles.add(title!);
      descriptions.add(description!);
      expect(attr(html, /<link rel="canonical" href="([^"]*)">/)).toBe(`${ORIGIN}/${page}`);
      expect(html.match(/<h1[\s>]/g), `${page} has one h1`).toHaveLength(1);
    }
  });

  it('use no ids twice on a page', () => {
    for (const page of docsPages) {
      const ids = [...read(page).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i), page).toEqual([]);
    }
  });

  it('have nothing inline that the content security policy would block, and valid structured data', () => {
    for (const page of docsPages) {
      const html = read(page);
      expect(html, page).not.toMatch(/\sstyle="|<style|\son\w+="/);
      // Only JSON-LD, which browsers never run, may sit inline.
      expect(html, page).not.toMatch(/<script(?![^>]*\s(src=|type="application\/ld\+json"))/);
      for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
        expect(() => JSON.parse(m[1]!), page).not.toThrow();
      }
    }
  });
});

describe('the whole site', () => {
  it('leaves every source prompt readable without JavaScript', () => {
    const page = read('build.html');
    const examples = [...page.matchAll(/data-example="([^"]+)"/g)].map((m) => m[1]);
    expect(examples).toEqual(['vault', 'journal', 'reading', 'bank', 'home']);
    for (const example of examples) {
      const tag = page.match(new RegExp(`<[^>]* id="example-${example}"[^>]*>`))?.[0];
      expect(tag, example).toBeDefined();
      expect(tag, example).not.toContain('hidden');
    }
  });

  it('keeps existing deep links into the public pages', () => {
    const anchors = {
      'index.html': [
        'above-h', 'works', 'paths', 'kept', 'outlast', 'access', 'questions', 'waiting',
        'works-h', 'paths-h', 'kept-h', 'outlast-h', 'access-h', 'questions-h',
        'panel-iphone', 'panel-android', 'panel-none', 'fact-1', 'fact-2', 'fact-3',
      ],
      'setup.html': ['asks-h', 'ways-h', 'prompt'],
      'build.html': ['mcp-h', 'rules-h', 'send-h', 'copy-example'],
    };
    for (const [page, ids] of Object.entries(anchors)) {
      const html = read(page);
      for (const id of ['main', 'top', ...ids]) expect(html.includes(`id="${id}"`), `${page}#${id}`).toBe(true);
    }
  });

  it('resolves each control to its target and each local image to a file', () => {
    for (const page of htmlFiles()) {
      const html = read(page);
      for (const [, id] of html.matchAll(/\s(?:data-copy|aria-controls|aria-labelledby|aria-describedby)="([^"]+)"/g)) {
        for (const target of id!.split(/\s+/)) expect(html, page).toContain(`id="${target}"`);
      }
      for (const [, path] of html.matchAll(/\ssrc="\/([^"]+)"/g)) {
        expect(existsSync(join(SITE, path!)), `${page} → ${path}`).toBe(true);
      }
    }
  });

  it('links only to pages, files and headings that exist', () => {
    const broken: string[] = [];
    for (const page of htmlFiles()) {
      const html = read(page);
      for (const [, ref] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
        if (!ref!.startsWith('/') || ref!.startsWith('//')) continue;
        const [path, anchor] = ref!.split('#') as [string, string | undefined];
        const file = path === '/' ? 'index.html' : path.endsWith('/') ? `${path.slice(1)}index.html` : path.slice(1);
        if (!existsSync(join(SITE, file))) {
          broken.push(`${page} → ${ref}`);
          continue;
        }
        if (anchor && file.endsWith('.html') && !read(file).includes(`id="${anchor}"`)) broken.push(`${page} → ${ref}`);
      }
      for (const [, anchor] of html.matchAll(/\shref="#([^"]+)"/g)) {
        if (!html.includes(`id="${anchor}"`)) broken.push(`${page} → #${anchor}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('has a sitemap listing every public page, and a robots.txt pointing to it', () => {
    const sitemap = read('sitemap.xml');
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(ORIGIN, ''));
    for (const page of docsPages) expect(listed, page).toContain(`/${page}`);
    for (const path of listed) {
      const file = path === '/' ? 'index.html' : path.slice(1);
      expect(existsSync(join(SITE, file)), path).toBe(true);
      expect(read(file), path).not.toContain('name="robots" content="noindex"');
    }
    expect(read('robots.txt')).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  it('links to the docs from the home page', () => {
    expect(read('index.html')).toContain('href="/docs/index.html"');
  });
});

describe('search discovery', () => {
  it('lists exactly the canonical, indexable pages once in the sitemap', () => {
    const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]!);
    const expected = htmlFiles().filter(p => p !== '404.html').map(page => {
      const html = read(page);
      const url = ORIGIN + (page === 'index.html' ? '/' : '/' + page);
      expect(html).toContain(`<link rel="canonical" href="${url}">`);
      expect(html).toContain(`<meta property="og:url" content="${url}">`);
      expect(html).not.toContain('noindex');
      return url;
    });
    expect(urls.sort()).toEqual(expected.sort());
    expect(read('404.html')).toContain('content="noindex"');
  });

  it('links the software identity on the homepage to every guide and its source date', () => {
    const data = (page: string) => JSON.parse(read(page).match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1]!);
    const graph = data('index.html')['@graph'];
    const software = graph.find((node: Record<string, string>) => node['@type'] === 'SoftwareSourceCode');
    expect(software.codeRepository).toContain('github.com/');
    expect(graph.find((node: Record<string, string>) => node['@type'] === 'WebPage').mainEntity['@id']).toBe(software['@id']);
    for (const a of articles) {
      const path = pagePath(a.slug);
      expect(data(path.slice(1))).toMatchObject({
        '@type': 'TechArticle', url: ORIGIN + path, dateModified: a.updated, about: { '@id': software['@id'] },
      });
      expect(read('llms.txt')).toContain(ORIGIN + path);
    }
  });
});
