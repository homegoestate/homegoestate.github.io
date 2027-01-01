import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const origin = 'https://homegoestate.github.io';
// Explicit public inventory. A checkout timestamp or a build date is not a content date.
export const owned = ['/referral/', '/buyer-plan/', '/seller-plan/', '/settlement/', '/handover/', '/family-plan/', '/policy/',
  '/', '/about.html', '/services.html', '/documents.html', '/news.html',
  '/contact.html', '/tools.html', '/tainan-map/', '/tainan-map/find/', '/loan-forecast/', '/inheritance-tax-issues/',
  '/test-Property-tax/', '/holding-tax.html', '/repurchase-refund.html', '/property-tax.html'];
export const related = ['/anxin-city/', '/anxin-city/detective/', '/anxin-city/atlas/',
  '/anxin-city/first-day/', '/anxin-city/first-day/handover/', '/anxin-city/first-day/lantern/',
  '/anxin-city/fucheng/', '/anxin-city/taiwan/', '/line-member-booking/'];
// These pages received new result links, navigation or descriptive structured data in this revision.
// Update deliberately after substantive edits. Never advance dates on a no-op rebuild.
// The nine related pages were part of this revision too, so keep their dates in
// the sitemap even though their files are served by the candidate overlays.
const changes = Object.fromEntries([...owned, ...related].map(path => [path, '2026-12-26']));
for (const route of ['/referral/', '/buyer-plan/', '/seller-plan/', '/settlement/', '/handover/', '/family-plan/', '/policy/', '/', '/tools.html', '/services.html', '/news.html', '/documents.html', '/contact.html', '/about.html', '/repurchase-refund.html', '/inheritance-tax-issues/', '/loan-forecast/']) changes[route]='2027-01-02';
export function towerEntries(file = resolve(root, 'tainan-map/tower/urls.json')) {
  if (!existsSync(file)) return [];
  const json = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const rows = Array.isArray(json) ? json : json.urls ?? json.pages;
  if (!Array.isArray(rows)) throw Error('tower/urls.json must contain an array');
  const base = '/tainan-map/tower/';
  return rows.map(entry => {
    let raw = typeof entry === 'string' ? entry : entry && typeof entry === 'object'
      ? entry.loc ?? entry.url ?? entry.path ?? entry.href
      : undefined;
    if (!raw || typeof raw !== 'string') throw Error('Missing tower URL');
    if (/^tainan-map\//.test(raw)) raw = '/' + raw;
    if (/^tower\//.test(raw)) raw = '/tainan-map/' + raw;
    const u = new URL(raw, origin + base);
    if (u.origin !== origin || u.username || u.password || u.search || u.hash ||
        !/^\/tainan-map\/tower\/(?:[a-z0-9_-]+\/?)?(?:index\.html)?$/i.test(u.pathname))
      throw Error('Unexpected tower URL');
    const path = u.pathname.replace(/\/index\.html$/, '/').replace(/([^/])$/, '$1/');
    const date = entry && typeof entry === 'object' ? entry.lastmod : undefined;
    if (date) {
      let valid = false;
      if (/^\d{4}-\d\d-\d\d$/.test(date)) {
        try { valid = new Date(date).toISOString().slice(0,10) === date; } catch {}
      }
      if (!valid) throw Error('Invalid tower content date');
    }
    return {path, date};
  });
}
export function sitemap(file) {
  const seen = new Set();
  const lines = [...[...owned, ...related].map(path=>({path,date:changes[path]})), ...towerEntries(file)].map(({path,date})=>{
    if (seen.has(path)) throw Error('Duplicate URL: ' + path);
    seen.add(path);
    return '  <url><loc>' + origin + path + '</loc>' + (date ? '<lastmod>'+date+'</lastmod>' : '') + '</url>';
  });
  return ['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',...lines,'</urlset>',''].join('\n');
}
if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const target = resolve(root, 'sitemap.xml');
  const xml = sitemap();
  if (process.argv.includes('--check')) {
    if (readFileSync(target,'utf8').replace(/\r\n/g,'\n') !== xml) throw Error('Rebuild sitemap.xml');
  } else writeFileSync(target,xml);
  console.log(xml.match(/<loc>/g).length+' public URLs');
}
