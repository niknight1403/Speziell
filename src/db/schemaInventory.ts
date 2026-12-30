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
