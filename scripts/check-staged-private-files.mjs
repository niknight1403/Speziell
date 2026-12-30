#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const allowedEnvTemplates = new Set(['.env.example', '.env.sample', '.env.template', '.env.dist']);
const keyTypes = '(?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED) )?';
const privateKeyBlockPattern = new RegExp([
  '-----BEGIN ', keyTypes, 'PRIVATE KEY-----[\\s\\S]{20,}?-----END ', keyTypes, 'PRIVATE KEY-----',
].join(''), 'i');
const dsnPattern = /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/([^\s:@/]+):([^\s@/]+)@[^\s"'<>]+/gi;
const providerPatterns = [
  { rule: 'HOSTING_TOKEN', pattern: /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/g },
  { rule: 'PAYMENT_API_KEY', pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { rule: 'CLOUD_ACCESS_KEY', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { rule: 'CHAT_API_TOKEN', pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g },
];
const assignmentPattern = /^[\t ]*(?:(?:export[\t ]+)?(?:const|let|var)[\t ]+|export[\t ]+)?["']?([A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY))["']?[\t ]*[:=][\t ]*["']?([^"'`\s,;#]{12,})/gm;
const dumpMagic = ['PG', 'DMP'].join('');
const dumpHeader = ['-- PostgreSQL', 'database dump'].join(' ');

function stagedPathRule(file) {
  const normalized = file.replaceAll('\\', '/');
  const basename = normalized.split('/').at(-1) ?? normalized;
  const lower = basename.toLowerCase();
  if (lower === '.env' || (lower.startsWith('.env.') && !allowedEnvTemplates.has(lower))) return 'PRIVATE_ENV_FILE';
  if (/^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)$/i.test(basename)) return 'PRIVATE_KEY_FILE';
  if (/\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(basename)) return 'PRIVATE_KEY_FILE';
  if (/\.(?:dump|backup|bak|sql\.gz|sqlite|sqlite3|db)$/i.test(basename)) return 'DATABASE_DUMP_FILE';
  return null;
}

function isDocumentedPlaceholder(value) {
  const text = value.trim();
  return /^<[^<>\r\n]+>$/.test(text) || /^\{\{[^}\r\n]+\}\}$/.test(text) ||
    /^(?:redacted|replace[_-]?me|change[_-]?me|example|dummy|fake|synthetic|placeholder|password|passwd|pass|token|secret|your[_-][a-z0-9_-]+|not[_-]?a[_-]?secret)$/i.test(text);
}

function hasHighEntropy(value) {
  const text = value.trim();
  const classes = [/[a-z]/.test(text), /[A-Z]/.test(text), /\d/.test(text), /[^A-Za-z0-9]/.test(text)].filter(Boolean).length;
  return text.length >= 20 && classes >= 3;
}

function contentRules(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);
  const rules = new Set();
  if (text.includes(dumpMagic) || text.startsWith(dumpHeader)) rules.add('DATABASE_DUMP_CONTENT');
  if (privateKeyBlockPattern.test(text)) rules.add('PRIVATE_KEY_MATERIAL');
  dsnPattern.lastIndex = 0;
  for (const match of text.matchAll(dsnPattern)) {
    if (!isDocumentedPlaceholder(match[1]) && !isDocumentedPlaceholder(match[2])) rules.add('DSN_WITH_CREDENTIALS');
  }
  for (const { rule, pattern } of providerPatterns) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) rules.add(rule);
  }
  assignmentPattern.lastIndex = 0;
  for (const match of text.matchAll(assignmentPattern)) {
    const value = match[2].replace(/["']$/, '');
    if (!isDocumentedPlaceholder(value) && hasHighEntropy(value)) rules.add('SENSITIVE_ASSIGNMENT');
  }
  return [...rules];
}

function stagedPaths() {
  const output = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z'], { encoding: 'utf8' });
  return output.split('\0').filter(Boolean);
}

function inspectStagedFile(file) {
  const rules = new Set();
  const pathRule = stagedPathRule(file);
  if (pathRule) rules.add(pathRule);
  try {
    const bytes = execFileSync('git', ['show', `:${file}`], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
    for (const rule of contentRules(bytes)) rules.add(rule);
  } catch {
    rules.add('STAGED_BLOB_UNREADABLE');
  }
  return [...rules];
}

function main() {
  let files;
  try {
    files = stagedPaths();
  } catch {
    console.error('BLOCKED GIT_INDEX_UNAVAILABLE');
    process.exitCode = 2;
    return;
  }
  const findings = [];
  for (const file of files) for (const rule of inspectStagedFile(file)) findings.push({ file, rule });
  if (findings.length) {
    for (const { file, rule } of findings) console.error(`BLOCKED ${rule} ${file}`);
    console.error(`BLOCKED ${findings.length} staged finding(s); staged contents were not printed.`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS staged private-material guard: ${files.length} staged file(s) checked; contents were not printed.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
