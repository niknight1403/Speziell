const UTC_MICROSECOND_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const TIMESTAMP_COLUMN = /^(?:[a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*$/i;

export function isUtcMicrosecondTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_MICROSECOND_TIMESTAMP.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 23) === value.slice(0, 23);
}

export function cursorTime(column: string): string {
  if (!TIMESTAMP_COLUMN.test(column)) throw new TypeError('CURSOR_COLUMN_INVALID');
  return `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}
