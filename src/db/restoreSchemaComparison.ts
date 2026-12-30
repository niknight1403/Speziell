export interface RestoreStructureEntry {
  kind: string;
  key: string;
  definition: string;
}

export interface RestoreStructureDifference {
  kind: string;
  key: string;
  status: 'missing' | 'unexpected' | 'changed';
}

export interface RestoreStructureComparison {
  differences: RestoreStructureDifference[];
  acceptedNormalization: 'specialist_niche_readiness_associative_and' | null;
}

function parens(sql: string): Array<{ open: number; close: number; parent: number | undefined }> {
  const stack: number[] = [];
  const pairs: Array<{ open: number; close: number; parent: number | undefined }> = [];
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const character = sql[i];
    if (quote) {
      if (character === quote) {
        if (sql[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === '(') stack.push(i);
    if (character === ')') {
      const open = stack.pop();
      if (open === undefined) return [];
      pairs.push({ open, close: i, parent: stack.at(-1) });
    }
  }
  return stack.length || quote ? [] : pairs;
}

function topWords(sql: string): string[] {
  let depth = 0;
  let quote: string | null = null;
  const words: string[] = [];
  for (let i = 0; i < sql.length; i += 1) {
    const character = sql[i];
    if (quote) {
      if (character === quote) {
        if (sql[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === '(') {
      depth += 1;
      continue;
    }
    if (character === ')') {
      depth -= 1;
      continue;
    }
    if (depth === 0 && /[a-zA-Z_]/.test(character)) {
      let end = i + 1;
      while (end < sql.length && /[a-zA-Z0-9_]/.test(sql[end])) end += 1;
      words.push(sql.slice(i, end).toUpperCase());
      i = end - 1;
    }
  }
  return words;
}

function associativeAndOnly(left: string, right: string): boolean {
  const [long, short] = left.length > right.length ? [left, right] : [right, left];
  if (long.length - short.length !== 2) return false;
  const begin = long.indexOf('AS enabled,');
  const end = long.indexOf('AS profile_valid', begin);
  if (begin < 0 || end <= begin) return false;
  const pairs = parens(long);
  for (const pair of pairs) {
    if (pair.parent === undefined || pair.open < begin || pair.close >= end) continue;
    if (long.slice(0, pair.open) + long.slice(pair.open + 1, pair.close) + long.slice(pair.close + 1) !== short) continue;
    const parent = pairs.find((candidate) => candidate.open === pair.parent);
    if (!parent) continue;
    const inside = topWords(long.slice(pair.open + 1, pair.close));
    const outside = topWords(long.slice(parent.open + 1, parent.close));
    if (!inside.includes('AND') || !outside.includes('AND') || inside.some((word) => word === 'OR' || word === 'NOT')
      || outside.some((word) => word === 'OR' || word === 'NOT')) continue;
    const before = long.slice(parent.open + 1, pair.open).trim();
    const after = long.slice(pair.close + 1, parent.close).trim();
    if ((!before || /\bAND$/i.test(before)) && (!after || /^AND\b/i.test(after))) return true;
  }
  return false;
}

function identity(kind: string, key: string): string {
  return `${kind}\u0000${key}`;
}

/** Allow only the exact historical PostgreSQL deparse difference documented for this restore drill. */
export function isDocumentedRestoreNormalization(
  kind: string,
  key: string,
  expectedDefinition: string,
  actualDefinition: string,
): boolean {
  return kind === 'view' && key === 'specialist_niche_readiness' && associativeAndOnly(expectedDefinition, actualDefinition);
}

/** List every structural object that is missing, unexpected, or changed. */
export function compareRestoreStructures(
  expected: readonly RestoreStructureEntry[],
  actual: readonly RestoreStructureEntry[],
): RestoreStructureComparison {
  const expectedByIdentity = new Map(expected.map((entry) => [identity(entry.kind, entry.key), entry]));
  const actualByIdentity = new Map(actual.map((entry) => [identity(entry.kind, entry.key), entry]));
  const identities = [...new Set([...expectedByIdentity.keys(), ...actualByIdentity.keys()])].sort();
  const differences: RestoreStructureDifference[] = [];
  for (const itemIdentity of identities) {
    const expectedEntry = expectedByIdentity.get(itemIdentity);
    const actualEntry = actualByIdentity.get(itemIdentity);
    const entry = expectedEntry ?? actualEntry;
    if (!entry) continue;
    if (!expectedEntry) differences.push({ kind: entry.kind, key: entry.key, status: 'unexpected' });
    else if (!actualEntry) differences.push({ kind: entry.kind, key: entry.key, status: 'missing' });
    else if (expectedEntry.definition !== actualEntry.definition) {
      differences.push({ kind: entry.kind, key: entry.key, status: 'changed' });
    }
  }
  let acceptedNormalization: RestoreStructureComparison['acceptedNormalization'] = null;
  if (differences.length === 1 && differences[0].status === 'changed') {
    const difference = differences[0];
    const expectedEntry = expectedByIdentity.get(identity(difference.kind, difference.key));
    const actualEntry = actualByIdentity.get(identity(difference.kind, difference.key));
    if (expectedEntry && actualEntry && isDocumentedRestoreNormalization(
      difference.kind,
      difference.key,
      expectedEntry.definition,
      actualEntry.definition,
    )) acceptedNormalization = 'specialist_niche_readiness_associative_and';
  }
  return { differences, acceptedNormalization };
}
