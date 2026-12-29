import { sql, SQL } from 'drizzle-orm';
import type { Table } from './entities.ts';

export type Dialect = 'sqlite' | 'postgres' | 'mysql';
type Nullable<T> = { [K in keyof T]-?: null extends T[K] ? K : never }[keyof T];
type Insert<T> = Omit<T, Nullable<T>> & Partial<Pick<T, Nullable<T>>>;
type Filter<T> = { [K in keyof T]?: NonNullable<T[K]> | SQL };

function where<T>(filter: Filter<T>) {
  const parts = Object.entries(filter).map(([key, value]) => {
    if (value == null) throw new Error('Missing filter value');
    const op = value instanceof SQL ? value : sql`= ${value}`;
    return sql`${sql.identifier(key)} ${op}`;
  });
  if (!parts.length) throw new Error('Missing filter');
  return sql.join(parts, sql` and `);
}

const columns = (keys: string[]) => sql.join(keys.map(key => sql.identifier(key)), sql`, `);

// Drizzle's tagged SQL keeps values bound and quotes identifiers per driver.
// One mapper shares the entity and filter types across all three databases.
export class EntityManager {
  readonly dialect: Dialect;
  readonly run: (statement: SQL) => Promise<number>;
  private readonly rows: (statement: SQL) => Promise<unknown[]>;
  constructor(dialect: Dialect, rows: EntityManager['rows'], run: EntityManager['run']) {
    this.dialect = dialect;
    this.rows = rows;
    this.run = run;
  }

  async all<T>(statement: SQL): Promise<T[]> {
    const rows = await this.rows(statement);
    // PostgreSQL (and some MySQL configurations) return BIGINT as text.
    for (const row of rows as Record<string, unknown>[]) {
      for (const key of ['generation', 'modified', 'seen', 'expires']) {
        if (typeof row[key] === 'string') row[key] = Number(row[key]);
      }
    }
    return rows as T[];
  }

  async first<T>(statement: SQL) {
    return (await this.all<T>(statement)).at(0);
  }

  find<T>(table: Table<T>) {
    return this.all<T>(sql`select * from ${table}`);
  }

  findBy<T>(table: Table<T>, filter: Filter<T>) {
    return this.all<T>(sql`select * from ${table} where ${where(filter)}`);
  }

  findOneBy<T>(table: Table<T>, filter: Filter<T>, lock = false) {
    const suffix = lock && this.dialect !== 'sqlite' ? sql`for update` : sql.empty();
    return this.first<T>(sql`select * from ${table} where ${where(filter)} limit 1 ${suffix}`);
  }

  async findOneByOrFail<T>(table: Table<T>, filter: Filter<T>, lock = false) {
    const row = await this.findOneBy(table, filter, lock);
    if (!row) throw new Error('Expected a database row');
    return row;
  }

  async existsBy<T>(table: Table<T>, filter?: Filter<T>) {
    return !!await this.first(sql`select 1 from ${table} ${filter && sql`where ${where(filter)}`} limit 1`);
  }

  async countBy<T>(table: Table<T>, filter?: Filter<T>) {
    const row = await this.first<{ total: number }>(
      sql`select count(*) as total from ${table} ${filter && sql`where ${where(filter)}`}`);
    return Number(row!.total);
  }

  async delete<T>(table: Table<T>, filter: Filter<T>) {
    return { affected: await this.run(sql`delete from ${table} where ${where(filter)}`) };
  }

  async update<T>(table: Table<T>, filter: Filter<T>, fields: Partial<T>) {
    const set = Object.entries(fields).map(([key, value]) => sql`${sql.identifier(key)} = ${value}`);
    return { affected: await this.run(sql`update ${table} set ${sql.join(set, sql`, `)} where ${where(filter)}`) };
  }

  insert<T>(table: Table<T>, data: Insert<T>) {
    return this.run(sql`insert into ${table} (${columns(Object.keys(data))}) values ${Object.values(data)}`);
  }
}
