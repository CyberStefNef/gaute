export interface SQLResult<T = Record<string, unknown>> {
  success: boolean;
  results: T[];
  meta: { changes: number; last_row_id?: number; duration?: number };
}
export interface SQLPreparedStatement {
  bind(...values: unknown[]): SQLPreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<SQLResult<T>>;
  run<T = Record<string, unknown>>(): Promise<SQLResult<T>>;
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]>;
}
export interface SQLDatabase {
  prepare(sql: string): SQLPreparedStatement;
  batch<T = Record<string, unknown>>(statements: SQLPreparedStatement[]): Promise<SQLResult<T>[]>;
}
