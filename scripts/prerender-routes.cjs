'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');
const SEO_ROUTES_PATH = path.join(ROOT, 'src', 'data', 'seoRoutes.json');
const ORIGIN = 'https://www.admissiontracker.site';

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function replaceMetaTag(html, attrName, attrValue, newContent) {
  const escapedContent = escapeHtml(newContent);
  const re = new RegExp(
    `(<meta\\b[^>]*\\b${attrName}=["']${attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*\\bcontent=)["'][^"']*["']`,
    'i'
  );
  if (re.test(html)) {
    return html.replace(re, `$1"${escapedContent}"`);
  }
  const reverseRe = new RegExp(
    `(<meta\\b[^>]*\\bcontent=)["'][^"']*["']([^>]*\\b${attrName}=["']${attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>)`,
    'i'
  );
  return html.replace(reverseRe, `$1"${escapedContent}"$2`);
}

function renderRouteHtml(baseHtml, route, meta) {
  const canonicalUrl = `${ORIGIN}${route === '/' ? '/' : route}`;
  let out = baseHtml;

  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`);
  out = out.replace(
    /(<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=)["'][^"']*["']/i,
    `$1"${canonicalUrl}"`
  );
  out = replaceMetaTag(out, 'name', 'description', meta.description);
  out = replaceMetaTag(out, 'property', 'og:title', meta.title);
  out = replaceMetaTag(out, 'property', 'og:description', meta.description);
  out = replaceMetaTag(out, 'property', 'og:url', canonicalUrl);
  out = replaceMetaTag(out, 'name', 'twitter:title', meta.title);
  out = replaceMetaTag(out, 'name', 'twitter:description', meta.description);
  out = out.replace(
    /("url"\s*:\s*)"https:\/\/www\.admissiontracker\.site\/?"/,
    `$1${JSON.stringify(canonicalUrl)}`
  );

  return out;
}

function main() {
  if (!fs.existsSync(DIST_INDEX)) {
    throw new Error(`Missing build output ${DIST_INDEX}; run vite build before prerender-routes.cjs`);
  }
  const baseHtml = fs.readFileSync(DIST_INDEX, 'utf8');
  const routes = JSON.parse(fs.readFileSync(SEO_ROUTES_PATH, 'utf8'));

  let generated = 0;
  for (const [route, meta] of Object.entries(routes)) {
    if (route === '/') continue;
    const clean = route.replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    const outDir = path.join(DIST_DIR, clean);
    fs.mkdirSync(outDir, { recursive: true });
    const outHtml = renderRouteHtml(baseHtml, route, meta);
    fs.writeFileSync(path.join(outDir, 'index.html'), outHtml, 'utf8');
    generated++;
  }
  console.log(`Prerendered ${generated} route HTML documents in dist/`);
}

if (require.main === module) {
  main();
}

module.exports = { renderRouteHtml };
