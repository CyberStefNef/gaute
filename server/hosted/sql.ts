/** The part of SQLite the contribution stores use, on Node and on Durable Objects. */
type SqlValue = string | number | null;
type SqlRow = Record<string, unknown>;
export interface SqlDatabase {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...values: SqlValue[]): SqlRow | undefined;
    all(...values: SqlValue[]): SqlRow[];
    run(...values: SqlValue[]): unknown;
  };
  transaction<T>(action: () => T): T;
  close(): void;
}
