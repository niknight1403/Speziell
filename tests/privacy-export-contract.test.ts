import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import { MarketplaceService } from '../src/marketplace/marketplaceService.js';
import { collectReviewExport } from '../src/privacy/requests.js';

const privacyDoc = readFileSync(new URL('../docs/privacy-operator.md', import.meta.url), 'utf8');
const marketplaceDoc = readFileSync(new URL('../docs/SPRINTS_11-20.md', import.meta.url), 'utf8');
const syntheticUserId = '00000000-0000-4000-8000-000000000071';

function documentedTextBlock(document: string, heading: string): string[] {
  const marker = `**${heading}**\n\n\`\`\`text\n`;
  const start = document.indexOf(marker);
  if (start < 0) throw new Error(`Dokumentierter Vertragsblock fehlt: ${heading}`);
  const contentStart = start + marker.length;
  const end = document.indexOf('\n\`\`\`', contentStart);
  if (end < 0) throw new Error(`Dokumentierter Vertragsblock ist nicht geschlossen: ${heading}`);
  return document.slice(contentStart, end).trim().split(/\s+/).filter(Boolean);
}

function documentedBulletList(document: string, heading: string): string[] {
  const marker = `**${heading}**\n`;
  const start = document.indexOf(marker);
  if (start < 0) throw new Error(`Dokumentierte Liste fehlt: ${heading}`);
  const entries: string[] = [];
  for (const line of document.slice(start + marker.length).split('\n')) {
    if (line.startsWith('- ')) entries.push(line.slice(2));
    else if (entries.length > 0) break;
  }
  return entries;
}

function syntheticReader(queries: string[]) {
  return {
    async query(sql: string) {
      queries.push(sql);
      if (sql.startsWith('SELECT role FROM users WHERE id=$1')) {
        return { rows: [{ role: 'CUSTOMER' }], rowCount: 1 };
      }
      if (sql.startsWith('SELECT (SELECT count(*)::int FROM (')) {
        return { rows: [{}], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as DbExecutor;
}

describe('S71 Export-Dokumentation gegen implementierte Verträge', () => {
  it('gleicht Review-Export-Umschlag, Abschnittsschlüssel und Auslassungsliste exakt ab', async () => {
    const queries: string[] = [];
    const review = await collectReviewExport(syntheticReader(queries), syntheticUserId);

    expect(documentedTextBlock(privacyDoc, 'JSON-Umschlagfelder (exakter Vertrag)').sort())
      .toEqual(Object.keys(review).sort());
    expect(documentedTextBlock(privacyDoc, 'JSON-Abschnittsschlüssel (exakte `records`-Keys)').sort())
      .toEqual(Object.keys(review.records).sort());
    expect(documentedBulletList(privacyDoc, 'Exportierte `omitted`-Liste')).toEqual(review.omitted);
  });

  it('belegt die dokumentierten Ausschlüsse gegen die tatsächlich ausgeführten Abfragen', async () => {
    const queries: string[] = [];
    await collectReviewExport(syntheticReader(queries), syntheticUserId);

    expect(privacyDoc).toContain('**keine Passwort-Hashes, Zugriffstokens, fremden Nachrichtenkörper, Rohzahlungsereignisse oder Bild-/PDF-Dateiinhalte**');
    const allSql = queries.join('\n');
    expect(allSql).not.toMatch(/\b(password_hash|access_token|refresh_token|bearer_token)\b/i);

    const foreignMessages = queries.find((sql) => sql.includes('m.sender_user_id<>$1'));
    expect(foreignMessages).toBeDefined();
    expect(foreignMessages).not.toMatch(/\bbody\b/i);
    const ownMessages = queries.find((sql) => /^SELECT id,inquiry_id,body,created_at FROM inquiry_messages WHERE sender_user_id=\$1/.test(sql));
    expect(ownMessages).toMatch(/SELECT id,inquiry_id,body,created_at/i);

    const paymentMetadata = queries.find((sql) => /FROM billing_events e/.test(sql));
    expect(paymentMetadata).toMatch(/SELECT e\.event_id,e\.type,e\.received_at FROM billing_events/i);
    expect(paymentMetadata).not.toMatch(/\b(payload|raw_event|data|object)\b/i);

    const mediaQueries = queries.filter((sql) => /\b(media_files|unikate_media|craft_cards)\b/.test(sql) && /octet_length\(/i.test(sql));
    expect(mediaQueries).toHaveLength(3);
    for (const sql of mediaQueries) {
      const projection = sql.split(/\bFROM\b/i, 1)[0];
      expect(projection).not.toMatch(/(?:^|,)\s*(?:[a-z_]+\.)?data\s*(?:,|$)/i);
    }
  });

  it('hält die dokumentierte Feldliste des begrenzten GET /me/export mit der Rückgabe synchron', async () => {
    const line = marketplaceDoc.split('\n').find((candidate) => candidate.startsWith('- `/me/export` liefert genau '));
    expect(line).toBeDefined();
    const match = line?.match(/^- `\/me\/export` liefert genau (.+); es ist keine vollständige DSGVO-Auskunft\.$/);
    expect(match).not.toBeNull();
    const documentedFields = Array.from(match?.[1].matchAll(/`([^`]+)`/g) ?? [], (result) => result[1]);

    const service = new MarketplaceService(syntheticReader([]));
    const result = await service.exportOwnData({ userId: syntheticUserId, role: 'CUSTOMER' });
    expect(documentedFields.sort()).toEqual(Object.keys(result).sort());
  });
});
