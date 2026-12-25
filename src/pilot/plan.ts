export type PilotState = 'ready' | 'running' | 'paused' | 'finished';
export interface PilotMetrics {
  candidates: number;
  optedIn: number;
  approved: number;
  feedback: number;
  profiles: number;
  inquiries: number;
  offers: number;
}
export const normalizeCompanyName = (name: string) => name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
// Approximate Heinsberg city centre, consistent with the existing market acceptance fixtures.
// Profile coordinates are user-provided; operators must verify identity and location too.
export function withinPilotRadius(latitude: number, longitude: number): boolean {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) return false;
  const rad=Math.PI/180;
  const a=Math.sin((latitude-51.06)*rad/2)**2 + Math.cos(51.06*rad)*Math.cos(latitude*rad)*Math.sin((longitude-6.1)*rad/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,a)))<=30;
}
export interface CandidateKeys { nameKey: string; urlKey: string; sourceUrl: string }
export function candidateKeys(name: string, value: string): CandidateKeys {
  const url = new URL(value);
  // A source is only stored as evidence; never requested by the server.
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.') ||
      url.hostname.endsWith('.local') || /^(?:\d|\[)/.test(url.hostname)) throw new Error('INVALID_SOURCE');
  const nameKey = normalizeCompanyName(name);
  if (nameKey.length < 2) throw new Error('INVALID_NAME');
  url.hash = '';
  url.search = '';
  const domain = url.hostname.replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return { nameKey, urlKey: domain + path.toLowerCase(), sourceUrl: url.href };
}
export function elapsedDay(startedAt: Date | null, now: Date): number {
  return startedAt ? Math.min(14, Math.max(1, Math.floor((now.getTime() - startedAt.getTime()) / 86_400_000) + 1)) : 0;
}
export function pilotPlan(day: number, state: PilotState, legal: boolean, m: PilotMetrics) {
  const goals = [
    { id: 'research', title: '10–15 Fachbetriebe recherchieren', from: 1, to: 3, completed: m.candidates, target: 10, legal: false },
    { id: 'legal', title: 'Impressum, Datenschutz und Einwilligungsprozess prüfen', from: 1, to: 3, completed: Number(legal), target: 1, legal: false },
    { id: 'feedback', title: '3 freiwillige Feedbackgespräche dokumentieren', from: 1, to: 3, completed: m.feedback, target: 3, legal: true },
    { id: 'profiles', title: '5 tatsächlich aktive Betriebsprofile prüfen', from: 4, to: 7, completed: m.profiles, target: 5, legal: true },
    { id: 'inquiries', title: '10 reale qualifizierte Anfragen zuordnen', from: 8, to: 11, completed: m.inquiries, target: 10, legal: true },
    { id: 'offers', title: '3 Anfragen mit echten Angeboten nachweisen', from: 12, to: 14, completed: m.offers, target: 3, legal: true },
  ];
  return goals.map(g => ({ id: g.id, title: g.title, from: g.from, to: g.to, completed: g.completed, target: g.target,
    status: g.completed >= g.target ? 'complete'
      : state === 'finished' ? 'missed' : g.legal && !legal ? 'blocked' : state === 'paused' ? 'paused'
        : day < g.from ? 'planned' : day > g.to ? 'overdue' : 'ready', reason: g.completed < g.target && g.legal && !legal ? 'Rechtliches Gate zum Abgleich nicht freigegeben' : null }));
}
