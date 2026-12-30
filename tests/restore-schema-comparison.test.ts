import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { compareRestoreStructures, type RestoreStructureEntry } from '../src/db/restoreSchemaComparison.js';

const readinessKey = 'specialist_niche_readiness';
const longReadiness = 'SELECT x AS enabled, ((a AND b) AND c) AS profile_valid';
const shortReadiness = 'SELECT x AS enabled, (a AND b AND c) AS profile_valid';
const entry = (kind: string, key: string, definition: string): RestoreStructureEntry => ({ kind, key, definition });

describe('S123 Restore-Strukturvergleich', () => {
  it('weist alle geänderten, fehlenden und zusätzlichen Constraints, Views und Trigger vollständig aus', () => {
    const result = compareRestoreStructures(
      [
        entry('constraint', 'users.users_email_key', 'UNIQUE (email)'),
        entry('constraint', 'users.users_state_check', 'CHECK (state <> \'\')'),
        entry('trigger', 'users.users_touch_updated_at', 'CREATE TRIGGER touch BEFORE UPDATE'),
        entry('trigger', 'users.users_legacy_audit', 'CREATE TRIGGER legacy AFTER UPDATE'),
        entry('view', 'specialist_niche_readiness', 'SELECT enabled AS profile_valid'),
        entry('view', 'retired_view', 'SELECT 1'),
      ],
      [
        entry('constraint', 'users.users_email_key', 'UNIQUE (lower(email))'),
        entry('constraint', 'public.s123_extra_constraint', 'CHECK (true)'),
        entry('trigger', 'users.users_touch_updated_at', 'CREATE TRIGGER touch AFTER UPDATE'),
        entry('trigger', 'users.users_new_audit', 'CREATE TRIGGER new AFTER UPDATE'),
        entry('view', 'specialist_niche_readiness', 'SELECT enabled, changed AS profile_valid'),
        entry('view', 'new_view', 'SELECT 2'),
      ],
    );

    expect(result.acceptedNormalization).toBeNull();
    expect(result.differences).toHaveLength(9);
    expect(result.differences).toEqual(expect.arrayContaining([
      { kind: 'constraint', key: 'users.users_email_key', status: 'changed' },
      { kind: 'constraint', key: 'users.users_state_check', status: 'missing' },
      { kind: 'constraint', key: 'public.s123_extra_constraint', status: 'unexpected' },
      { kind: 'trigger', key: 'users.users_touch_updated_at', status: 'changed' },
      { kind: 'trigger', key: 'users.users_legacy_audit', status: 'missing' },
      { kind: 'trigger', key: 'users.users_new_audit', status: 'unexpected' },
      { kind: 'view', key: readinessKey, status: 'changed' },
      { kind: 'view', key: 'retired_view', status: 'missing' },
      { kind: 'view', key: 'new_view', status: 'unexpected' },
    ]));
  });

  it('akzeptiert ausschließlich die dokumentierte Readiness-View-AND-Deparse-Normalisierung', () => {
    expect(compareRestoreStructures(
      [entry('view', readinessKey, longReadiness)],
      [entry('view', readinessKey, shortReadiness)],
    )).toEqual({
      differences: [{ kind: 'view', key: readinessKey, status: 'changed' }],
      acceptedNormalization: 'specialist_niche_readiness_associative_and',
    });

    const rejected: Array<[RestoreStructureEntry[], RestoreStructureEntry[]]> = [
      [[entry('view', readinessKey, 'SELECT x AS enabled, ((a OR b) AND c) AS profile_valid')],
        [entry('view', readinessKey, 'SELECT x AS enabled, (a OR b AND c) AS profile_valid')]],
      [[entry('view', 'other_view', longReadiness)], [entry('view', 'other_view', shortReadiness)]],
      [[entry('constraint', readinessKey, longReadiness)], [entry('constraint', readinessKey, shortReadiness)]],
      [[entry('view', readinessKey, longReadiness)], [entry('view', readinessKey, shortReadiness + ' ')]],
    ];
    for (const [expected, actual] of rejected) {
      expect(compareRestoreStructures(expected, actual).acceptedNormalization).toBeNull();
    }
  });

  it('verweigert die Normalisierung, sobald zusätzlich irgendein Strukturobjekt driftet', () => {
    const result = compareRestoreStructures(
      [
        entry('view', readinessKey, longReadiness),
        entry('constraint', 'users.users_email_key', 'UNIQUE (email)'),
      ],
      [
        entry('view', readinessKey, shortReadiness),
        entry('constraint', 'users.users_email_key', 'UNIQUE (lower(email))'),
      ],
    );
    expect(result.acceptedNormalization).toBeNull();
    expect(result.differences).toEqual(expect.arrayContaining([
      { kind: 'view', key: readinessKey, status: 'changed' },
      { kind: 'constraint', key: 'users.users_email_key', status: 'changed' },
    ]));
  });

  it('integriert den vollständigen strukturierten Vergleich in den Restore-Drill ohne Definitionstext-Logging', () => {
    const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
    expect(restore).toContain('compareRestoreStructures(source.structure,restored.structure)');
    expect(restore).toContain('comparison.differences.map(({kind,key,status})');
    expect(restore).toContain('S123 RESTORE STRUCTURE DIFFERENCES');
    expect(restore).not.toContain('diff.slice(0,8)');
    expect(restore).not.toContain('associativeAndOnly(');
  });
});
