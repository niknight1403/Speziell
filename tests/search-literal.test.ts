import { describe, expect, it, vi } from 'vitest';
import type { DbExecutor } from '../src/billing/entitlementService.js';
import type { Actor } from '../src/marketplace/marketplaceService.js';
import { CraftService } from '../src/craft/service.js';
import { CraftCollectionService } from '../src/craft/collections.js';
import { UnikateCatalogService } from '../src/unikate/catalog.js';

const ACTOR: Actor = { userId: '11111111-1111-4111-8111-111111111111', role: 'CUSTOMER' };
const searches = ['%_"Äther-S80', 'café_"%S80'];
const terms = (value: string) => [value.normalize('NFC').trim().toLocaleLowerCase('de-DE')];

describe('S80 literal SQL search', () => {
  it('binds wildcard-like Unicode and quoted terms without changing SQL shape or exceeding the page bound', async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [], rowCount: 0 }));
    const db = { query } as unknown as DbExecutor;
    const cards = new CraftService(db);
    const collections = new CraftCollectionService(db);
    const unikate = new UnikateCatalogService(db);

    expect(await cards.list(ACTOR, 'feed', { q: searches[0], limit: 1 })).toEqual({ cards: [], nextCursor: null });
    expect(await cards.list(ACTOR, 'feed', { q: searches[1], limit: 1 })).toEqual({ cards: [], nextCursor: null });
    expect(await collections.list(ACTOR, 'feed', { q: searches[0], limit: 1 })).toEqual({ collections: [], nextCursor: null });
    expect(await collections.list(ACTOR, 'feed', { q: searches[1], limit: 1 })).toEqual({ collections: [], nextCursor: null });
    expect(await unikate.list(ACTOR, { q: searches[0], limit: 1 })).toEqual({ listings: [], more: false, nextCursor: null });
    expect(await unikate.list(ACTOR, { q: searches[1], limit: 1 })).toEqual({ listings: [], more: false, nextCursor: null });

    const calls = query.mock.calls;
    for (const [firstIndex, limitIndex] of [[0, 5], [2, 5], [4, 9]] as const) {
      const first = calls[firstIndex]!;
      const second = calls[firstIndex + 1]!;
      expect(first[0]).toContain('strpos(lower(');
      expect(first[0]).toContain('unnest($3::text[])');
      expect(first[0]).toBe(second[0]);
      expect(first[0]).not.toContain(searches[0]);
      expect(second[0]).not.toContain(searches[1]);
      expect(first[1]?.[2]).toEqual(terms(searches[0]));
      expect(second[1]?.[2]).toEqual(terms(searches[1]));
      expect(first[1]?.[limitIndex]).toBe(2);
      expect(second[1]?.[limitIndex]).toBe(2);
    }
  });
});
