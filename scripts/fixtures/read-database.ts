import { getTableName, type SQL } from 'drizzle-orm';
import { PgDialect, type PgTable } from 'drizzle-orm/pg-core';

export interface Query {
  table: string;
  params: unknown[];
  sql: string;
}

export const database = {
  available: true,
  queries: [] as Query[],
  read: async (_query: Query): Promise<unknown[]> => [],
};

// Execute on await, like Drizzle. Tests control completion to expose duplicate
// overlapping reads without a production connection or timing thresholds.
export function tryGetDb() {
  if (!database.available) return null;
  const read = (table: PgTable, condition: SQL | undefined): Query => ({ table: getTableName(table), ...(condition ? new PgDialect().sqlToQuery(condition) : { params: [], sql: '' }) });
  return {
    $count: async (table: PgTable, condition: SQL) => (await database.read(read(table, condition))).length,
    select: () => ({
      from: (table: PgTable) => {
        let query = read(table, undefined), limit = Infinity, offset = 0;
        const builder = {
          where: (condition: SQL | undefined) => { query = read(table, condition); return builder; },
          orderBy: (..._order: SQL[]) => builder,
          limit: (rows: number) => { limit = rows; return builder; },
          offset: (rows: number) => { offset = rows; return builder; },
          then: (resolve: (rows: unknown[]) => unknown, reject: (error: unknown) => unknown) => {
            database.queries.push(query);
            return database.read(query).then((rows) => rows.slice(offset, offset + limit)).then(resolve, reject);
          },
        };
        return builder;
      },
    }),
  };
}
export const getDb = tryGetDb;
