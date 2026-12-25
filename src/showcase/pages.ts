import type { PublicProject } from './showcaseService.js';

export interface PageConfig { publicUrl: string; mediaUrl: string; intakeUrl: string }

export const escapeHtml = (v: unknown) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const label = (slug: string) => slug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

function card(p: PublicProject, c: PageConfig): string {
  const img = (key: string, alt: string) => `<img src="${escapeHtml(`${c.mediaUrl}/${key}`)}" alt="${alt}" width="320">`;
  const cta = `${c.intakeUrl}?tag=${encodeURIComponent(p.tag)}&region=${encodeURIComponent(p.region)}`;
  return `<article>${p.boosted ? '<p><strong>Anzeige</strong></p>' : ''}<h2>${escapeHtml(p.title)}</h2>
<p>${escapeHtml(p.company_name)} · ${escapeHtml(p.room_type)} · ${escapeHtml(p.budget_min_eur)}–${escapeHtml(p.budget_max_eur)} € · ${escapeHtml(p.duration_days)} Tage</p>
${img(p.before_key, 'Vorher')} ${img(p.after_key, 'Nachher')}
<p><a href="${escapeHtml(cta)}">Ähnlichen Spezialisten anfragen</a></p></article>`;
}

function page(title: string, path: string, c: PageConfig, image: string | undefined, body: string): string {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title><link rel="canonical" href="${escapeHtml(c.publicUrl + path)}">
<meta property="og:title" content="${escapeHtml(title)}">${image ? `<meta property="og:image" content="${escapeHtml(`${c.mediaUrl}/${image}`)}">` : ''}
</head><body><nav aria-label="Rechtliche Informationen"><a href="/impressum">Impressum</a> · <a href="/datenschutz">Datenschutzhinweise</a></nav><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

export const projectPage = (p: PublicProject, c: PageConfig) =>
  page(p.title, `/projects/${p.id}`, c, p.after_key, card(p, c));

export const seoPage = (tag: string, region: string, list: PublicProject[], c: PageConfig) =>
  page(`Spezialist für ${label(tag)} in ${label(region)}`, `/spezialist/${tag}/${region}`, c, list[0]?.after_key,
    list.map((p) => card(p, c)).join(''));

export const sitemap = (entries: Array<{ tag: string; region: string }>, c: PageConfig) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries
    .map((e) => `<url><loc>${escapeHtml(`${c.publicUrl}/spezialist/${e.tag}/${e.region}`)}</loc></url>`).join('')}</urlset>`;
