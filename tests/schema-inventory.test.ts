import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertExactRelationInventory, compareRelationInventories, compareSchemaInventories } from '../src/db/schemaInventory.js';

describe('Schema-Inventarvergleich', () => {
  it('vergleicht die durch Migrationen erzeugte Referenz unabhängig von Sortierung', () => {
    const expected = {
      tables: ['users', 'inquiries'],
      constraints: ['users.users_pkey:p', 'inquiries.inquiries_customer_fkey:f'],
    };
    const actual = {
      tables: ['inquiries', 'users'],
      constraints: ['inquiries.inquiries_customer_fkey:f', 'users.users_pkey:p'],
    };
    expect(compareSchemaInventories(expected, actual)).toEqual({
      missingTables: [], unexpectedTables: [], missingConstraints: [], unexpectedConstraints: [],
    });
  });

  it('reports every missing and unexpected table and named constraint', () => {
    expect(compareSchemaInventories(
      { tables: ['users', 'inquiries'], constraints: ['users.users_pkey:p', 'users.users_email_key:u'] },
      { tables: ['users', 's47_extra'], constraints: ['users.users_pkey:p', 's47_extra.s47_extra_pkey:p'] },
    )).toEqual({
      missingTables: ['inquiries'],
      unexpectedTables: ['s47_extra'],
      missingConstraints: ['users.users_email_key:u'],
      unexpectedConstraints: ['s47_extra.s47_extra_pkey:p'],
    });
  });

  it('compares exact relation inventories independent of order', () => {
    expect(compareRelationInventories(['r:users', 'i:users_pkey', 'v:ready'], ['v:ready', 'r:users', 'i:users_pkey']))
      .toEqual({ missingRelations: [], unexpectedRelations: [] });
    expect(() => assertExactRelationInventory(['r:users', 'v:ready'], ['r:users', 'r:unexpected']))
      .toThrow('S122_RELATION_INVENTORY_MISMATCH');
  });

  it('reports all missing and unexpected relation kinds without leaking them from the failure marker', () => {
    const difference = compareRelationInventories(
      ['r:users', 'i:users_pkey', 'S:users_id_seq', 'v:ready'],
      ['r:users', 'i:other_idx', 'S:users_id_seq', 'm:ready_cache'],
    );
    expect(difference).toEqual({
      missingRelations: ['i:users_pkey', 'v:ready'],
      unexpectedRelations: ['i:other_idx', 'm:ready_cache'],
    });
    try {
      assertExactRelationInventory(['r:users', 'v:ready'], ['r:users', 'r:unexpected']);
      throw new Error('S122_EXPECTED_FAIL_CLOSED_ASSERTION');
    } catch (error) {
      expect((error as Error).message).toBe('S122_RELATION_INVENTORY_MISMATCH');
    }
  });

  it('runs restore relation preflight before the target row-data fingerprint', () => {
    const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
    const relationPreflight = restore.indexOf('assertExactRelationInventory(sourceBefore.relations,await readRelationInventory(restoredDb,pair.restore));');
    const dataFingerprint = restore.indexOf('const restoredBefore=await hashDatabase(restoredDb,pair.restore);');
    expect(relationPreflight).toBeGreaterThanOrEqual(0);
    expect(dataFingerprint).toBeGreaterThan(relationPreflight);
    expect(restore).toContain('manifest={relations,tables:data,views,sequences:seq');
  });
});
