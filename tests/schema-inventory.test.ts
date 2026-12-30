import { describe, expect, it } from 'vitest';
import { compareSchemaInventories } from '../src/db/schemaInventory.js';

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
});
