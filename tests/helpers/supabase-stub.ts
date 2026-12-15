type Row = Record<string, any>;

export interface SupabaseStub {
  client: any;
  tables: Record<string, Row[]>;
  inserted: Record<string, Row[]>;
  /** Conflict target passed to upsert(), keyed by table. */
  upsertConflicts: Record<string, string[]>;
  updated: Record<string, Row[]>;
  deleted: Record<string, Row[]>;
}

let idCounter = 0;
const nextId = () => `stub-${++idCounter}`;

/**
 * A minimal in-memory stand-in for a Supabase client.
 *
 * It supports the query shapes this codebase actually uses:
 *   .from(t).select(cols).eq(c, v).maybeSingle()
 *   .from(t).select(cols).in(c, [v]).order(c, { ascending }).limit(n)
 *   .from(t).select(cols, { count: 'exact', head: true }).eq(c, v)
 *   .from(t).insert(row).select().single()
 *   .from(t).update(row).eq(c, v).select().single()
 *   .from(t).delete().eq(c, v)
 *
 * Every chain is awaitable directly, matching PostgrestBuilder's thenable
 * behaviour, and terminal helpers (`single`, `maybeSingle`) resolve to the
 * `{ data, error }` envelope the real client returns.
 */
export function createSupabaseStub(seed: Record<string, Row[]>): SupabaseStub {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = rows.map((row) => ({ ...row }));
  }

  const inserted: Record<string, Row[]> = {};
  const upsertConflicts: Record<string, string[]> = {};
  const updated: Record<string, Row[]> = {};
  const deleted: Record<string, Row[]> = {};

  const record = (bucket: Record<string, Row[]>, table: string, row: Row) => {
    bucket[table] = bucket[table] || [];
    // A copy, not the live row: otherwise a later update rewrites history and
    // "what was inserted" becomes unanswerable.
    bucket[table].push({ ...row });
  };

  function builder(table: string) {
    tables[table] = tables[table] || [];

    const equals: Array<[string, any]> = [];
    const memberships: Array<[string, Set<any>]> = [];
    const notNulls: string[] = [];
    const nulls: string[] = [];
    const disjunctions: Array<Array<[string, string]>> = [];
    const ranges: Array<[string, 'gt' | 'gte' | 'lt' | 'lte', any]> = [];
    let ignoreConflictOn: string[] | null = null;
    let mergeConflictOn: string[] | null = null;
    let sort: { column: string; ascending: boolean } | null = null;
    let take: number | null = null;
    let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let counting = false;
    let headOnly = false;
    let payload: Row | Row[] | null = null;
    let settled: Row[] | null = null;

    // PostgREST filters an embedded resource with a dotted path, e.g.
    // .eq('attendance_sessions.course_section_id', id). Resolve those against
    // the nested fixture object rather than a literal key.
    const value = (row: Row, column: string): any =>
      column.split('.').reduce<any>((current, segment) => {
        if (current === null || current === undefined) return undefined;
        return Array.isArray(current) ? current[0]?.[segment] : current[segment];
      }, row);

    const matches = (row: Row) =>
      equals.every(([column, expected]) => value(row, column) === expected) &&
      memberships.every(([column, values]) => values.has(value(row, column))) &&
      notNulls.every((column) => value(row, column) !== null && value(row, column) !== undefined) &&
      nulls.every((column) => value(row, column) === null || value(row, column) === undefined) &&
      disjunctions.every((alternatives) =>
        alternatives.some(([column, expected]) => String(value(row, column)) === expected),
      ) &&
      ranges.every(([column, operator, bound]) => {
        const actual = value(row, column);
        if (actual === null || actual === undefined) return false;
        if (operator === 'gt') return actual > bound;
        if (operator === 'gte') return actual >= bound;
        if (operator === 'lt') return actual < bound;
        return actual <= bound;
      });

    const run = (): Row[] => {
      if (settled) return settled;

      if (mode === 'insert') {
        let rows = (Array.isArray(payload) ? payload : [payload as Row]).map((row) => ({
          id: row.id ?? nextId(),
          ...row,
        }));
        // upsert(..., { ignoreDuplicates: true }) skips rows that collide on the
        // conflict target and returns only the rows it actually wrote.
        if (ignoreConflictOn) {
          const keys = ignoreConflictOn;
          const sameKey = (a: Row, b: Row) => keys.every((column) => a[column] === b[column]);
          const kept: Row[] = [];
          for (const row of rows) {
            if (tables[table].some((existing) => sameKey(existing, row)) || kept.some((other) => sameKey(other, row))) continue;
            kept.push(row);
          }
          rows = kept;
        }
        // A plain upsert updates the row that collides and inserts the rest,
        // as Postgres's ON CONFLICT DO UPDATE does.
        if (mergeConflictOn) {
          const keys = mergeConflictOn;
          const fresh: Row[] = [];
          const written: Row[] = [];
          for (const row of rows) {
            const existing = tables[table].find((candidate) => keys.every((column) => candidate[column] === row[column]));
            if (existing) {
              const { id: _ignored, ...changes } = row;
              Object.assign(existing, changes);
              record(updated, table, existing);
              written.push(existing);
            } else {
              fresh.push(row);
            }
          }
          for (const row of fresh) {
            tables[table].push(row);
            record(inserted, table, row);
          }
          settled = [...written, ...fresh];
          return settled;
        }
        for (const row of rows) {
          tables[table].push(row);
          record(inserted, table, row);
        }
        settled = rows;
        return settled;
      }

      if (mode === 'update') {
        const rows = tables[table].filter(matches);
        for (const row of rows) {
          Object.assign(row, payload as Row);
          record(updated, table, row);
        }
        settled = rows;
        return settled;
      }

      if (mode === 'delete') {
        const rows = tables[table].filter(matches);
        tables[table] = tables[table].filter((row) => !rows.includes(row));
        for (const row of rows) record(deleted, table, row);
        settled = rows;
        return settled;
      }

      let rows = tables[table].filter(matches);
      if (sort) {
        const { column, ascending } = sort;
        rows = [...rows].sort((a, b) => {
          if (a[column] === b[column]) return 0;
          const comparison = a[column] > b[column] ? 1 : -1;
          return ascending ? comparison : -comparison;
        });
      }
      if (take !== null) rows = rows.slice(0, take);

      settled = rows;
      return settled;
    };

    const chain: any = {
      select: (_columns?: string, options?: { count?: string; head?: boolean }) => {
        if (options?.count) counting = true;
        if (options?.head) headOnly = true;
        return chain;
      },
      insert: (value: Row | Row[]) => {
        mode = 'insert';
        payload = value;
        return chain;
      },
      upsert: (value: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
        mode = 'insert';
        payload = value;
        if (options?.onConflict) {
          upsertConflicts[table] = options.onConflict.split(',').map((column) => column.trim());
          if (options.ignoreDuplicates) ignoreConflictOn = upsertConflicts[table];
          else mergeConflictOn = upsertConflicts[table];
        }
        return chain;
      },
      gt: (column: string, bound: any) => (ranges.push([column, 'gt', bound]), chain),
      gte: (column: string, bound: any) => (ranges.push([column, 'gte', bound]), chain),
      lt: (column: string, bound: any) => (ranges.push([column, 'lt', bound]), chain),
      lte: (column: string, bound: any) => (ranges.push([column, 'lte', bound]), chain),
      update: (value: Row) => {
        mode = 'update';
        payload = value;
        return chain;
      },
      delete: () => {
        mode = 'delete';
        return chain;
      },
      eq: (column: string, value: any) => {
        equals.push([column, value]);
        return chain;
      },
      in: (column: string, values: any[]) => {
        memberships.push([column, new Set(values)]);
        return chain;
      },
      // PostgREST or() takes a comma separated filter list; only the eq form is
      // modelled, which is what the application uses.
      or: (expression: string) => {
        const alternatives = expression.split(',').map((clause) => {
          const [column, operator, expected] = clause.split('.');
          return operator === 'eq' ? ([column, expected] as [string, string]) : null;
        });
        disjunctions.push(alternatives.filter(Boolean) as Array<[string, string]>);
        return chain;
      },
      // PostgREST .is() only ever tests null in this codebase.
      is: (column: string, value: null) => {
        if (value === null) nulls.push(column);
        return chain;
      },
      not: (column: string, operator: string) => {
        if (operator === 'is') notNulls.push(column);
        return chain;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        sort = { column, ascending: options?.ascending !== false };
        return chain;
      },
      limit: (count: number) => {
        take = count;
        return chain;
      },
      single: async () => {
        const rows = run();
        if (rows.length === 0) return { data: null, error: { message: 'No rows found' } };
        return { data: rows[0], error: null };
      },
      maybeSingle: async () => {
        const rows = run();
        return { data: rows[0] ?? null, error: null };
      },
      then: (
        resolve: (value: { data: Row[] | null; error: null; count?: number }) => any,
        reject?: (reason: any) => any,
      ) => {
        const rows = run();
        const envelope = counting
          ? { data: headOnly ? null : rows, error: null, count: rows.length }
          : { data: rows, error: null };
        return Promise.resolve(envelope as { data: Row[] | null; error: null; count?: number }).then(
          resolve,
          reject,
        );
      },
    };

    return chain;
  }

  return {
    client: { from: (table: string) => builder(table) },
    tables,
    inserted,
    upsertConflicts,
    updated,
    deleted,
  };
}
