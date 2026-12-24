'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');
const SEO_ROUTES_PATH = path.join(ROOT, 'src', 'data', 'seoRoutes.json');
const SNAPSHOT_PATH = path.join(ROOT, 'src', 'data', 'snapshot.json');
const PROFILES_PATH = path.join(ROOT, 'src', 'data', 'institutionProfiles.json');
const ORIGIN = 'https://www.admissiontracker.site';

const RESERVED = new Set([
  'calendar',
  'notices',
  'tools',
  'about',
  'contact',
  'disclaimer',
  'privacy',
  'api',
  'assets',
  'data',
  'logos',
]);

const ALIASES = {
  'IBA-JU': 'JU',
  IBAJU: 'JU',
  'RU-IBA': 'RU',
  RUIBA: 'RU',
  RU_IBA: 'RU',
  MEDICAL: 'DGME',
  MBBS: 'DGME',
};

function sanitizeSlug(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

function canonicalSlug(exam) {
  if (exam && exam.medicalCentral) return 'DGME';
  const raw = sanitizeSlug(exam && exam.universityShortName);
  if (raw) {
    if (ALIASES[raw]) return ALIASES[raw];
    const compact = raw.replace(/-/g, '');
    if (ALIASES[compact]) return ALIASES[compact];
    if (!RESERVED.has(raw.toLowerCase())) return raw;
  }
  return sanitizeSlug((exam && exam.universityName) || (exam && exam.id) || 'INSTITUTION');
}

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

function buildInstitutionSeoRoutes() {
  if (!fs.existsSync(SNAPSHOT_PATH)) return {};
  const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  const profiles = fs.existsSync(PROFILES_PATH)
    ? JSON.parse(fs.readFileSync(PROFILES_PATH, 'utf8'))
    : {};
  const map = {};
  for (const exam of snapshot.exams || []) {
    if (!exam || !exam.id) continue;
    const slug = canonicalSlug(exam);
    if (!slug || RESERVED.has(slug.toLowerCase()) || map[`/${slug}`]) continue;
    const prof = profiles[slug];
    const displayName = (prof && prof.displayName) || exam.universityName || slug;
    const shortName = (prof && prof.shortName) || exam.universityShortName || slug;
    map[`/${slug}`] = {
      title: `${shortName} Admission 2026–27 — ${displayName} | Admission Tracker`,
      description: `Live application status, exam dates, fees, eligibility, circulars, and notices for ${displayName} (${shortName}).`,
    };
  }
  return map;
}

function main() {
  if (!fs.existsSync(DIST_INDEX)) {
    throw new Error(`Missing build output ${DIST_INDEX}; run vite build before prerender-routes.cjs`);
  }
  const baseHtml = fs.readFileSync(DIST_INDEX, 'utf8');
  const staticRoutes = JSON.parse(fs.readFileSync(SEO_ROUTES_PATH, 'utf8'));
  const institutionRoutes = buildInstitutionSeoRoutes();
  const allRoutes = { ...staticRoutes, ...institutionRoutes };

  let generated = 0;
  for (const [route, meta] of Object.entries(allRoutes)) {
    if (route === '/') continue;
    const clean = route.replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    const outDir = path.join(DIST_DIR, clean);
    fs.mkdirSync(outDir, { recursive: true });
    const outHtml = renderRouteHtml(baseHtml, route, meta);
    fs.writeFileSync(path.join(outDir, 'index.html'), outHtml, 'utf8');
    generated++;
  }
  console.log(
    `Prerendered ${generated} route HTML documents (${Object.keys(institutionRoutes).length} institution hubs) in dist/`
  );
}

if (require.main === module) {
  main();
}

module.exports = { renderRouteHtml, buildInstitutionSeoRoutes };
