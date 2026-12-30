#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const expectedRuntimeDependencies = {
  fastify: '^5.0.0',
  'jpeg-js': '0.4.4',
  pg: '^8.13.0',
  zod: '^4.6.7',
};

function normalizedRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return {};
  return Object.fromEntries(Object.entries(record).sort(([left], [right]) => left.localeCompare(right)));
}

function sameRecord(left, right) {
  return JSON.stringify(normalizedRecord(left)) === JSON.stringify(normalizedRecord(right));
}

function isValidIntegrity(value) {
  return typeof value === 'string' && value.trim().split(/\s+/).every((entry) =>
    /^(?:sha1|sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2}$/.test(entry));
}

export function inspectDependencyLock(manifest, lockfile) {
  const findings = new Set();
  if (lockfile?.lockfileVersion !== 3) findings.add('LOCKFILE_VERSION_UNSUPPORTED');

  const root = lockfile?.packages?.[''];
  if (!root) {
    findings.add('LOCK_ROOT_MISSING');
    return [...findings];
  }
  if (!manifest?.name || manifest.name !== lockfile.name || manifest.name !== root.name) {
    findings.add('PACKAGE_NAME_MISMATCH');
  }

  for (const key of ['dependencies', 'devDependencies']) {
    if (!sameRecord(manifest?.[key], root[key])) findings.add(`ROOT_${key.toUpperCase()}_MISMATCH`);
  }
  if (!sameRecord(manifest?.dependencies, expectedRuntimeDependencies)) {
    findings.add('RUNTIME_DEPENDENCY_SET_CHANGED');
  }

  for (const [path, entry] of Object.entries(lockfile.packages)) {
    if (!path) continue;
    if (!entry || typeof entry.version !== 'string' || !entry.version) {
      findings.add('PACKAGE_VERSION_MISSING');
      continue;
    }
    let url;
    try {
      url = new URL(entry.resolved);
    } catch {
      findings.add('PACKAGE_SOURCE_INVALID');
      continue;
    }
    if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org' || url.username || url.password) {
      findings.add('PACKAGE_SOURCE_NOT_ALLOWED');
    }
    if (!isValidIntegrity(entry.integrity)) findings.add('PACKAGE_INTEGRITY_MISSING_OR_INVALID');
  }

  return [...findings];
}

function main() {
  let manifest;
  let lockfile;
  try {
    manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    lockfile = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  } catch {
    console.error('BLOCKED DEPENDENCY_LOCK_UNREADABLE');
    process.exitCode = 2;
    return;
  }

  const findings = inspectDependencyLock(manifest, lockfile);
  if (findings.length) {
    for (const finding of findings) console.error(`BLOCKED ${finding}`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS dependency lock: ${Object.keys(lockfile.packages).length - 1} package entries; runtime set unchanged; npm origins and integrity metadata verified.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
