export interface SchemaInventory {
  tables: readonly string[];
  constraints: readonly string[];
}

export interface SchemaInventoryDifference {
  missingTables: string[];
  unexpectedTables: string[];
  missingConstraints: string[];
  unexpectedConstraints: string[];
}

export interface RelationInventoryDifference {
  missingRelations: string[];
  unexpectedRelations: string[];
}

function onlyIn(left: readonly string[], right: readonly string[]): string[] {
  const rightSet = new Set(right);
  return [...new Set(left)].filter((value) => !rightSet.has(value)).sort();
}

/** Compare the loaded schema to an independently replayed migration reference. */
export function compareSchemaInventories(
  expected: SchemaInventory,
  actual: SchemaInventory,
): SchemaInventoryDifference {
  return {
    missingTables: onlyIn(expected.tables, actual.tables),
    unexpectedTables: onlyIn(actual.tables, expected.tables),
    missingConstraints: onlyIn(expected.constraints, actual.constraints),
    unexpectedConstraints: onlyIn(actual.constraints, expected.constraints),
  };
}

/** Compare schema-scoped PostgreSQL relation keys before any row-data fingerprinting. */
export function compareRelationInventories(
  expected: readonly string[],
  actual: readonly string[],
): RelationInventoryDifference {
  return {
    missingRelations: onlyIn(expected, actual),
    unexpectedRelations: onlyIn(actual, expected),
  };
}

/** Fail closed with a bounded marker instead of exposing relation names in test logs. */
export function assertExactRelationInventory(expected: readonly string[], actual: readonly string[]): void {
  const difference = compareRelationInventories(expected, actual);
  if (difference.missingRelations.length || difference.unexpectedRelations.length) {
    throw new Error('S122_RELATION_INVENTORY_MISMATCH');
  }
}
