// Bindet das Studio in die vorhandene App ein. Mehrfaches Ausführen ist unschädlich.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const stop = (text) => { console.error(`Abgebrochen, nichts geändert: ${text}`); process.exit(1); };

for (const name of readdirSync('src/routes')) {
  if (name !== 'studio.ts' && /\.(get|post)\(\s*['"`]\/(media|studio)\b/.test(readFileSync(`src/routes/${name}`, 'utf8'))) {
    stop(`src/routes/${name} belegt bereits /media oder /studio.`);
  }
}
let server = readFileSync('src/server.ts', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (!server.includes('studioRoutes')) {
  const importLine = /^import \{ speziellRoutes \}.*$/m;
  const anchor = 'await app.register(speziellRoutes,';
  if (!importLine.test(server) || !server.includes(anchor) || !server.includes('getAuthUser')) stop('src/server.ts hat einen unerwarteten Aufbau.');
  server = server.replace(importLine, (line) => `${line}\nimport { studioRoutes } from './routes/studio.js';`)
    .replace(anchor, () => `await app.register(studioRoutes, { db, getAuthUser });\n${anchor}`);
  writeFileSync('src/server.ts', server);
}
if (!pkg.scripts?.smoke?.includes('smoke-studio')) {
  pkg.scripts = { ...pkg.scripts, smoke: [pkg.scripts?.smoke, 'node scripts/smoke-studio.mjs'].filter(Boolean).join(' && ') };
  writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
}
console.log('Studio ist eingebunden.');
