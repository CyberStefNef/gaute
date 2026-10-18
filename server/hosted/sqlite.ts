import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFileSync } from 'node:fs';

import type { SQLDatabase, SQLPreparedStatement, SQLResult } from '../queue/database';

function input(value: unknown): SQLInputValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint')
    return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    const copy = new Uint8Array(value.byteLength);
    copy.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return copy;
  }
  throw new TypeError('Unsupported SQLite parameter');
}
export class SQLiteStatement implements SQLPreparedStatement {
  constructor(
    readonly database: SQLiteDatabase,
    readonly sql: string,
    readonly values: SQLInputValue[] = [],
  ) {}
  bind(...values: unknown[]) {
    return new SQLiteStatement(this.database, this.sql, values.map(input));
  }
  execute<T = Record<string, unknown>>(): SQLResult<T> {
    const statement = this.database.sqlite.prepare(this.sql);
    if (statement.columns().length)
      return { success: true, results: statement.all(...this.values) as T[], meta: { changes: 0 } };
    const result = statement.run(...this.values);
    return {
      success: true,
      results: [],
      meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) },
    };
  }
  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.database.sqlite.prepare(this.sql).get(...this.values);
    return row ? ((column === undefined ? row : row[column]) as T) : null;
  }
  async all<T = Record<string, unknown>>() {
    return this.execute<T>();
  }
  async run<T = Record<string, unknown>>() {
    return this.execute<T>();
  }
  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    const statement = this.database.sqlite.prepare(this.sql),
      names = statement.columns().map((c) => c.name);
    statement.setReturnArrays(true);
    const rows = statement.all(...this.values) as unknown as T[];
    return options?.columnNames ? [names as T, ...rows] : rows;
  }
}
export class SQLiteDatabase implements SQLDatabase {
  readonly sqlite: DatabaseSync;
  constructor(
    filename: string,
    schemaFile = new URL('../../drizzle/0000_easy_triton.sql', import.meta.url),
  ) {
    this.sqlite = new DatabaseSync(filename, { timeout: 5000 });
    this.sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    // Apply the queue and notification migrations together at startup.
    const schema = readFileSync(schemaFile, 'utf8').replace(
      /CREATE TABLE /g,
      'CREATE TABLE IF NOT EXISTS ',
    );
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      this.sqlite.exec(schema);
      this.sqlite.exec(
        readFileSync(
          new URL('../../drizzle/0001_group_notifications.sql', import.meta.url),
          'utf8',
        ),
      );
      this.sqlite.exec('COMMIT');
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      this.sqlite.close();
      throw error;
    }
  }
  prepare(sql: string) {
    return new SQLiteStatement(this, sql);
  }
  async batch<T = Record<string, unknown>>(
    statements: SQLPreparedStatement[],
  ): Promise<SQLResult<T>[]> {
    // Nothing yields between claim, item upserts and operation IDs. Failed CAS
    // claims therefore cannot leave partial writes, including across processes.
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map((s) => {
        if (!(s instanceof SQLiteStatement) || s.database !== this)
          throw new Error('Statement belongs to another database');
        return s.execute<T>();
      });
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }
  close() {
    this.sqlite.close();
  }
}
