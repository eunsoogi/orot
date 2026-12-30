import type { SqlDatabase } from '@orot/storage';
import {
  asText,
  digest,
  varyingForm,
  withoutDigits,
} from './findingsByContent';

/** One database call of a flow, as it counts for the positions of a deletion.
 * `plain` is a single statement that can only read, outside a transaction.
 * `asked` is what the app asked and the rows that it got. */
export interface Call {
  plain: boolean;
  asked: string;
}

/** The calls of one run, by their position. `beside` holds the calls that came
 * while the deletion ran, or while the person typed right after it. They have
 * no position. */
export interface CallsOfFlow {
  calls: Call[];
  beside: Call[];
}

/** A `;` before the end can start a second statement, which may write. One
 * inside a text counts too: the call then runs, which is always safe. */
const onlyReads = (sql: string) =>
  /^\s*(?:SELECT\b[^;]*|PRAGMA\s+schema_version\s*);?\s*$/i.test(sql);

/** Digests of what the calls of many runs ask and get. IDs and times that a run
 * made get a name: an ID by the order in which the IDs of that run came up, and
 * all times one name together, because two of them can fall in one millisecond.
 * What the `seed` of the runs holds was there before and stays as it is. */
export function comparableCalls(seed: unknown) {
  const fixed = new Set(withoutDigits(asText(seed)).match(varyingForm));
  // Many calls read the same schema, which is long and has no value of a run.
  const same = new Map<string, string>();
  return (names: Map<string, string>, value: unknown) => {
    const text = asText(value);
    const known = same.get(text);
    if (known) return known;
    let varies = false;
    const found = digest(
      withoutDigits(text).replace(varyingForm, part => {
        if (fixed.has(part)) return part;
        varies = true;
        if (part.includes('T')) return 'a time';
        const name = names.get(part) ?? `ID ${names.size}`;
        names.set(part, name);
        return name;
      }),
    );
    if (!varies) same.set(text, found);
    return found;
  };
}

/** Notes every call of one run with its rows. */
export function noteCalls(comparable: ReturnType<typeof comparableCalls>) {
  const noted: CallsOfFlow = { calls: [], beside: [] };
  const names = new Map<string, string>();

  /** Calls that have not returned. An answer can end before its last ones do. */
  const pending = new Set<Promise<unknown>>();
  const untilReturned = <T>(call: Promise<T>) => {
    pending.add(call);
    const returned = () => pending.delete(call);
    call.then(returned, returned);
    return call;
  };
  const settled = async () => {
    while (pending.size) await Promise.allSettled([...pending]);
  };

  /** Calls `work`, which stands at `position` or beside the positions. */
  const note = async <T>(
    position: number | undefined,
    plain: boolean,
    work: (add: (part: unknown) => void) => Promise<T>,
  ) => {
    const call: Call = { plain, asked: 'unfinished' };
    if (position === undefined) noted.beside.push(call);
    else noted.calls[position - 1] = call;
    const parts: unknown[] = [];
    let end = 'failed';
    try {
      const result = await work(part => parts.push(part));
      end = 'done';
      return result;
    } finally {
      call.asked = comparable(names, [...parts, end]);
    }
  };

  /** The database as the flow gets it. `before` runs first for each call and
   * returns its position, and `look` sees each statement. */
  const watch = (
    database: SqlDatabase,
    before: () => Promise<number | undefined>,
    look: (sql: string, parameters?: readonly unknown[]) => void,
  ): SqlDatabase => {
    const execute: SqlDatabase['execute'] = async (sql, parameters) => {
      const position = await before();
      look(sql, parameters);
      return note(position, onlyReads(sql), async add => {
        add([sql, parameters]);
        const result = await database.execute(sql, parameters);
        add(result);
        return result;
      });
    };
    const transaction: SqlDatabase['transaction'] = async work => {
      const position = await before();
      return note(position, false, add =>
        database.transaction(tx =>
          work({
            ...tx,
            execute: async (sql, parameters) => {
              look(sql, parameters);
              add([sql, parameters]);
              const result = await tx.execute(sql, parameters);
              add(result);
              return result;
            },
          }),
        ),
      );
    };
    return {
      ...database,
      execute: (sql, parameters) => untilReturned(execute(sql, parameters)),
      transaction: work => untilReturned(transaction(work)),
    };
  };
  return { noted, watch, settled };
}

/** The last position whose deletion meets the same as one at `position`: every
 * call from `position` up to it only reads, and returned the same rows after the
 * deletion as `without` it. */
export function reachOf(
  position: number,
  { calls }: CallsOfFlow,
  without: CallsOfFlow,
) {
  let end = position;
  for (;;) {
    const after = calls[end - 1];
    const before = without.calls[end - 1];
    if (!after?.plain || !before?.plain || after.asked !== before.asked)
      return end;
    end += 1;
  }
}
