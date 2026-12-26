import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { lockedPhone } from '../../aiFeatures/integration/testSupport/lockedPhone';
import { catalogRowOwner } from '../../generatedReports/catalogRowOwner';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { recentAgentMemoryDetailProof } from '../../generatedReports/recentMemoryTap';
import { openRecentSavedRow } from '../../routes/openRecentSavedRow';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { savedBookmarkRemovalAdapter } from '../savedBookmarkRemovalTarget';
import { savedMemoryDatabaseOwner } from '../savedMemoryReturn';
import { loadUnifiedLocalMemories } from '../unifiedSavedMemories';
import { everySavedMemoryKind } from './everySavedMemoryKind';
import { ownLookupDatabase } from './ownLookupDatabase';
import { savedMemoryKind } from './savedMemoryKinds';

const live = () => true;
const history = 'manual-history:';
/** The newest memory, so the first page of the recent items has it. */
export const recentMemoryText = 'Synthetic recent memory';
const fs = require('node:fs') as {
  copyFileSync(from: string, to: string): void;
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: true; force: true }): void;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
const { tmpdir } = require('node:os') as { tmpdir(): string };

export type OpenedMemory = { memoryId: string; selectedOwner?: () => boolean };

/** One database file with every kind of saved memory. Each test gets a copy,
 * which it opens as the app does after a restart. */
export async function saveMemoriesOfEveryKind() {
  const directory = fs.mkdtempSync(join(tmpdir(), 'locked-memories-'));
  const saved = join(directory, 'saved.sqlite');
  const restoreFingerprint = installConsentFingerprint();
  const store = await everySavedMemoryKind();
  try {
    const { database } = store;
    const records = createRecordRepository(database);
    ownLookupDatabase(database, records);
    await store.saveHistory();
    await store.saveLinks();
    await new SqlCipherAgentMemoryStorage(database).append({
      id: 'recent-memory',
      text: recentMemoryText,
      vector: new Float32Array([1, 0]),
      tags: [],
      entities: [],
      importance: 0.5,
      createdAt: Date.parse('2036-01-01T00:00:00.000Z'),
      reinforcements: 0,
      meta: {
        memoryKey: 'recent-memory',
        kind: 'preference',
        provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      },
    });
    await completeCanonicalLocalStorageSetup(database, records, live);
    await database.execute(`VACUUM INTO '${saved}'`);
  } finally {
    store.close();
  }
  let copies = 0;
  return {
    async withCopy(run: (file: string) => Promise<void>) {
      const copy = join(directory, `copy-${copies++}.sqlite`);
      fs.copyFileSync(saved, copy);
      await run(copy);
    },
    remove() {
      restoreFingerprint();
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}

/** The recent items, selected as the app does. */
async function chooseRecent(
  database: SqlDatabase,
  id: string,
): Promise<OpenedMemory> {
  let page = await readProtectedRecentMaterialPage(
    { database, isCurrent: live },
    undefined,
    { signal: new AbortController().signal, isCurrent: live },
  );
  while (page.kind === 'pending') page = await page.advance();
  const row = page.rows.find(entry => entry.id === id);
  if (!row) throw new Error('The memory is not in the recent items.');
  const chosen: OpenedMemory[] = [];
  await openRecentSavedRow(
    row,
    item => {
      chosen.push({ memoryId: item.id, selectedOwner: catalogRowOwner(item) });
    },
    live,
    () => undefined,
    () => {},
  );
  if (!chosen[0]) throw new Error('The recent item did not open.');
  // Without this proof the detail would not check the exact chosen memory.
  if (!recentAgentMemoryDetailProof(chosen[0].selectedOwner))
    throw new Error('The recent item opened without its proof.');
  return chosen[0];
}

/** The app over this file on a phone that the test locks. */
export async function openLockedMemories(file: string) {
  const phone = lockedPhone();
  const { database: raw, close } = openSqliteTestDatabase(file);
  const database = guardedNativeDatabase(raw);
  ownLookupDatabase(database, createRecordRepository(database));
  const agentMemories = new SqlCipherAgentMemoryStorage(database);
  return {
    phone,
    /** By its kind, or by its ID where one kind has two rows. */
    async choose(target: string, recent: boolean): Promise<OpenedMemory> {
      const rows = await loadUnifiedLocalMemories();
      const row = rows.find(
        entry => entry.id === target || savedMemoryKind(entry) === target,
      );
      if (!row) throw new Error(`No saved ${target}.`);
      return recent
        ? chooseRecent(database, row.id)
        : { memoryId: row.id, selectedOwner: savedMemoryDatabaseOwner(rows) };
    },
    async remove({ memoryId }: OpenedMemory) {
      const row = (await loadUnifiedLocalMemories()).find(
        entry => entry.id === memoryId,
      )!;
      const unlink = savedBookmarkRemovalAdapter(row);
      if (unlink) await unlink({ current: live, confirm: async () => true });
      else if (memoryId.startsWith(history))
        await createManualHistoryRepository(database).delete(
          memoryId.slice(history.length),
        );
      else
        await database.execute(
          'DELETE FROM agent_memory_records WHERE id = ?',
          [memoryId],
        );
    },
    /** Another content under the identity that the person chose. */
    async replace({ memoryId }: OpenedMemory) {
      const text = 'Synthetic replacement';
      if (memoryId.startsWith(history)) {
        const id = memoryId.slice(history.length);
        const store = createManualHistoryRepository(database, {
          createId: () => id,
        });
        await store.delete(id);
        await store.create({
          kind: 'note',
          title: text,
          details: text,
          effectiveDate: { status: 'unknown' },
        });
        return;
      }
      const record = (await agentMemories.listRecords()).find(
        entry => entry.id === memoryId,
      )!;
      await agentMemories.append({ ...record, text });
    },
    close() {
      close();
      phone.restore();
    },
  };
}
