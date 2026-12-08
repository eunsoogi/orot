import type { SqlDatabase } from '@orot/storage';
import {
  isAvatarId,
  normalizeAssistantName,
  parseAppearance,
} from './appearance';
import type { AssistantAppearance } from './appearance';
import { AppearanceLoadError } from './appearanceLoadDiagnostics';
import type { AppearanceLoadStage } from './appearanceLoadDiagnostics';

/** Tag a rejection with the load step it came from without changing which
 * calls fail; the provider decides recovery and diagnostics from the step. */
async function step<T>(stage: AppearanceLoadStage, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    throw new AppearanceLoadError(stage, error);
  }
}

/** A single encrypted row commits the pair in one database transaction. */
export function createAppearanceStore(open: () => Promise<SqlDatabase>) {
  const prepare = async () => {
    const database = await step('storage-open', open);
    await step('settings-table', () =>
      database.execute(
        'CREATE TABLE IF NOT EXISTS assistant_appearance (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), value TEXT NOT NULL)',
      ),
    );
    return database;
  };
  return {
    async load(
      onConfigured?: (owner: SqlDatabase) => void,
    ): Promise<AssistantAppearance | null> {
      // A read never writes: a launch that has not saved a choice yet has no
      // table, which is the same as no saved choice. Only save creates it.
      const database = await step('storage-open', open);
      const table = await step('settings-table', () =>
        database.execute(
          "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'assistant_appearance'",
        ),
      );
      if (!table.rows.length) return null;
      const result = await step('settings-table', () =>
        database.execute(
          'SELECT value FROM assistant_appearance WHERE singleton = 1',
        ),
      );
      if (!result.rows.length) return null;
      const value = result.rows[0]?.value;
      // A value that is not text cannot be a saved choice. Like malformed
      // text it opens setup; the stored row stays until the person saves.
      if (typeof value !== 'string') return null;
      const appearance = parseAppearance(value);
      if (appearance) onConfigured?.(database);
      return appearance;
    },
    async save(appearance: AssistantAppearance): Promise<AssistantAppearance> {
      if (!isAvatarId(appearance.avatar)) throw new Error('avatar');
      const committed = {
        avatar: appearance.avatar,
        name: normalizeAssistantName(appearance.name ?? ''),
      };
      const database = await prepare();
      await database.transaction(async tx => {
        await tx.execute(
          'INSERT OR REPLACE INTO assistant_appearance (singleton, value) VALUES (1, ?)',
          [JSON.stringify(committed)],
        );
      });
      return committed;
    },
    async clear(): Promise<void> {
      const database = await prepare();
      await database.execute(
        'DELETE FROM assistant_appearance WHERE singleton = 1',
      );
    },
  };
}

export const appearanceStore = createAppearanceStore(async () => {
  const { openLocalAgentMemoryDatabase } =
    await import('../storage/secureDatabase');
  return openLocalAgentMemoryDatabase();
});
