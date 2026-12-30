import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const indexUrl = new URL('../docs/sprint-history.md', import.meta.url);
const index = readFileSync(indexUrl, 'utf8');
const heading = '## API- und Datenbanksicherheitsinvarianten';
const start = index.indexOf(heading);
const next = index.indexOf('\n## Aktuelle lokale Testbefehle', start);
const section = start >= 0 && next > start ? index.slice(start, next) : '';
const rows = section.split('\n').filter((line) => line.startsWith('|') && line.includes('`src/'));
const links = [...section.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map((match) => match[1]);

describe('S135 API-/DB-Sicherheitsinvarianten-Index', () => {
  it('verweist je Invariante auf Implementierung und konkrete Tests', () => {
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row).toMatch(/\]\(\.\.\/src\//);
      expect(row).toMatch(/\]\(\.\.\/tests\//);
    }
    expect(section).toContain('Rollen- und Routenautorisierung');
    expect(section).toContain('Bearer-Authentifizierung und CSRF-Grenze');
    expect(section).toContain('Sitzungswiderruf');
    expect(section).toContain('DB-Transaktionen und Rollback');
    expect(section).toContain('Migrationsreihenfolge und Checksum-Drift');
  });

  it('lässt jeden lokalen Source- und Testlink gegen einen vorhandenen Dateipfad auflösen', () => {
    expect(links.length).toBeGreaterThan(10);
    expect(links.every((path) => path.startsWith('../src/') || path.startsWith('../tests/'))).toBe(true);
    for (const path of links) expect(existsSync(new URL(path, indexUrl)), path).toBe(true);
  });
});
