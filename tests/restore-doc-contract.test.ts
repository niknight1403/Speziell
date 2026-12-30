import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const restoreDocs = readFileSync(new URL('../docs/backup-restore-drill.md', import.meta.url), 'utf8');
const internalDocs = readFileSync(new URL('../docs/internal-test.md', import.meta.url), 'utf8');
const wrapper = readFileSync(new URL('../scripts/internal-test-docker.sh', import.meta.url), 'utf8');
const restore = readFileSync(new URL('../scripts/internal-backup-restore.mjs', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../scripts/internal-test.mjs', import.meta.url), 'utf8');
const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts as Record<string, string>;
const commands = [
  'npm ci --legacy-peer-deps',
  'npm run build',
  'SPEZIELL_INTERNAL_TEST=1 npm run test:internal:docker',
];
const commandBlock = (text: string) => text.match(/```bash\n([\s\S]*?)\n```/)?.[1]?.split('\n') ?? [];

describe('S134 Restore-Dokumentationsvertrag', () => {
  it('dokumentiert genau die Setup-Befehle aus dem zentralen internen Testablauf', () => {
    expect(commandBlock(restoreDocs)).toEqual(commands);
    expect(commandBlock(internalDocs)).toEqual(commands);
    expect(scripts['test:internal:docker']).toBe('bash scripts/internal-test-docker.sh');
    expect(scripts['test:internal']).toContain('scripts/internal-test.mjs');
    expect(wrapper).toContain('npm run test:internal');
  });

  it('belegt genau zwei PostgreSQL-16-Container und getrennte Quell-/Zieldatenbanken', () => {
    expect((wrapper.match(/docker_local run -d --rm/g) ?? [])).toHaveLength(2);
    expect((wrapper.match(/postgres:16/g) ?? [])).toHaveLength(2);
    expect(wrapper).toContain('POSTGRES_DB="$db"');
    expect(wrapper).toContain('POSTGRES_DB="$restore_db"');
    expect(wrapper).toContain('[[ "$restore_port" != "$port" && "$restore_db" != "$db" ]]');
    expect(restoreDocs).toContain('genau zwei getrennte PostgreSQL-16-Container');
    expect(restoreDocs).toContain('genau einer frischen Quell-Datenbank und einer getrennten frischen Ziel-Datenbank');
  });

  it('gleicht die dokumentierten Dump-/Restore-Optionen mit den tatsächlich verwendeten Argumenten ab', () => {
    expect(restore).toContain("['exec',pair.sourceId,'pg_dump','--no-password','--format=custom','--no-owner','--no-acl','--schema='+target.schema,'-U',target.role,'-d',target.database]");
    expect(restore).toContain("['exec','-i',pair.restoreId,'pg_restore','--no-password','--exit-on-error','--single-transaction','--no-owner','--no-acl','-U',pair.restore.role,'-d',pair.restore.database]");
    expect(restoreDocs).toContain('pg_dump --format=custom --no-owner --no-acl --schema=<isoliertes Schema>');
    expect(restoreDocs).toContain('pg_restore --exit-on-error --single-transaction --no-owner --no-acl');
  });

  it('hält Loopback- und Produktionsgrenzen an den Implementierungen fest', () => {
    expect((wrapper.match(/-p 127\.0\.0\.1::5432/g) ?? [])).toHaveLength(2);
    expect(wrapper).toContain('[[ "$mapping" =~ ^127\\.0\\.0\\.1:([0-9]+)$ ]]');
    expect(wrapper).toContain('[[ "$restore_mapping" =~ ^127\\.0\\.0\\.1:([0-9]+)$ ]]');
    expect(runner).toContain("BIND_HOST:'127.0.0.1'");
    expect(runner).toContain("restoredBase='http://127.0.0.1:'+restoredPort");
    expect(restoreDocs).toContain('ausschließlich an `127.0.0.1` gebundenen Ports');
    expect(restoreDocs).toContain('auf Loopback gestartet');
    expect(wrapper).toContain('if [[ "${SPEZIELL_INTERNAL_TEST:-}" != 1 ]]');
    expect(wrapper).toContain('unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH');
    expect(restoreDocs).toContain('kein Produktionsbackup-Befehl');
    expect(restoreDocs).toContain('keinen produktiven Datenbestand');
    expect(restoreDocs).toContain('Es wird kein automatisches Produktionsbackup erstellt');
  });
});
