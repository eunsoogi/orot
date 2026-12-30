import type { SqlDatabase, SqlExecutor } from '@orot/storage';

const table = 'conversation_memory_switch';
/** The three earlier switches. A row with enabled = 0 exists only when the
 * person turned that switch off: a switch that nobody touched has no row, and
 * the app itself only ever wrote enabled rows. */
const earlierSwitches = [
  'ordinary_conversation_memory_enrollment',
  'authored_routine_memory_enrollment',
  'authored_note_memory_enrollment',
];

/** One switch for what the AI keeps on its own. The row is written only when the
 * person changes it, so a restored backup has the switch as the person left it. */
export async function setupConversationMemorySwitch(sql: SqlExecutor) {
  await sql.execute(
    `CREATE TABLE IF NOT EXISTS ${table} (` +
      'singleton INTEGER PRIMARY KEY NOT NULL CHECK(singleton = 1), ' +
      'enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)))',
  );
}

/** On until the person turns it off, now or with one of the earlier switches. */
export async function readsConversationMemorySwitch(
  sql: SqlExecutor,
): Promise<'on' | 'off'> {
  const { rows: found } = await sql.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${[table, ...earlierSwitches].map(() => '?').join(', ')})`,
    [table, ...earlierSwitches],
  );
  const present = new Set(found.map(row => row.name));
  if (present.has(table)) {
    const { rows } = await sql.execute(
      `SELECT enabled FROM ${table} WHERE singleton = 1`,
    );
    if (rows[0]) return rows[0].enabled === 1 ? 'on' : 'off';
  }
  for (const earlier of earlierSwitches) {
    if (!present.has(earlier)) continue;
    const { rows } = await sql.execute(
      `SELECT 1 FROM ${earlier} WHERE enabled = 0 LIMIT 1`,
    );
    if (rows.length) return 'off';
  }
  return 'on';
}

const listeners = new Set<() => void>();
/** The settings row of this switch, in the shape that every memory switch has. */
export const conversationMemorySwitchOwner = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  async openOwner() {
    const { openLocalAgentMemoryDatabase } =
      require('./secureDatabase') as typeof import('./secureDatabase');
    return createConversationMemorySwitch(await openLocalAgentMemoryDatabase());
  },
  readSettings: (owner: ConversationMemorySwitch) => owner.read(),
};

export type ConversationMemorySwitch = ReturnType<
  typeof createConversationMemorySwitch
>;

export function createConversationMemorySwitch(database: SqlDatabase) {
  const set = async (enabled: boolean, current: () => boolean) => {
    let saved = false;
    await database.transaction(async tx => {
      if (!current()) return;
      await setupConversationMemorySwitch(tx);
      await tx.execute(
        `INSERT INTO ${table} (singleton, enabled) VALUES (1, ?)
         ON CONFLICT(singleton) DO UPDATE SET enabled = excluded.enabled`,
        [enabled ? 1 : 0],
      );
      saved = true;
    });
    if (saved) for (const listener of [...listeners]) listener();
    return saved;
  };
  return {
    read: () => readsConversationMemorySwitch(database),
    enable: (current: () => boolean = () => true) => set(true, current),
    /** Turning it off holds also when the person leaves the screen at once. */
    revoke: () => set(false, () => true),
  };
}
