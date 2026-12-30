import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sprints11to20 = readFileSync(new URL('../docs/SPRINTS_11-20.md', import.meta.url), 'utf8');
const sprints32to41 = readFileSync(new URL('../docs/SPEZIELL_EVOLUTION_S32-S41.md', import.meta.url), 'utf8');
const historyIndex = readFileSync(new URL('../docs/sprint-history.md', import.meta.url), 'utf8');
const internalTest = readFileSync(new URL('../docs/internal-test.md', import.meta.url), 'utf8');
const packageScripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts as Record<string, string>;
const snapshotMarker = /Historischer Sprint-Snapshot.*Stand: `([0-9]{4}-[0-9]{2}-[0-9]{2})`; geprüft auf Revision `([a-f0-9]{40})`/;

describe('S132 historische Sprint-Dokumentation', () => {
  it('bindet beide archivierten Übersichten an Datum und Basisrevision', () => {
    const metadata = [sprints11to20, sprints32to41].map((document) => document.match(snapshotMarker));
    expect(metadata.every(Boolean)).toBe(true);
    expect(metadata.map((entry) => entry?.[1])).toEqual(['2026-12-30', '2026-12-30']);
    expect(metadata[0]?.[2]).toBe(metadata[1]?.[2]);
    expect(metadata[0]?.[2]).toBe('337655aae5d9bdff39f987e4bf5c795f0393fca0');
  });

  it('verweist aus jedem historischen Dokument auf die aktuelle Testeinordnung', () => {
    for (const document of [sprints11to20, sprints32to41]) {
      expect(document).toContain('[aktuelle Testbefehle und Einordnung](sprint-history.md)');
      expect(document.toLowerCase()).toContain('historisch');
    }
    expect(sprints32to41).toMatch(/Evidence checkpoint \(historical evidence only; not a current test report\)/);
  });

  it('listet nur vorhandene aktuelle Package-Scripts und hält den E2E-Blocker sichtbar', () => {
    const commands = [
      ['test', 'npm test'],
      ['typecheck', 'npm run typecheck'],
      ['build', 'npm run build'],
      ['test:migration-integrity:postgres', 'npm run test:migration-integrity:postgres'],
      ['test:internal:candidate-gates', 'npm run test:internal:candidate-gates'],
    ] as const;
    const commandBlock = historyIndex.match(/```bash\n([\s\S]*?)\n```/)?.[1] ?? '';
    for (const [script, command] of commands) {
      expect(packageScripts[script]).toBeTruthy();
      expect(commandBlock).toContain(command);
    }
    expect(historyIndex).toContain('[interne Testgrenzen](internal-test.md)');
    expect(internalTest).toContain('S23_UPLOAD_STATUS_201_GOT_400');
    expect(historyIndex).toContain('S23_UPLOAD_STATUS_201_GOT_400');
    expect(historyIndex).toMatch(/zählt nicht als bestanden/i);
  });
});
