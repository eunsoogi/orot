import { sameSchemaCookie } from '../storage/addedIndexSchemaCookie';
import {
  localConversationMemoryIdPrefix,
  type SqlExecutor,
} from '@orot/storage';
import type { RecentMaterialRow } from './catalog';
import {
  readRecentManualNoteCorrectionStamp,
  readRecentManualNoteTapCookie,
  readRecentManualNoteTipStamps,
} from '../storage/recentManualNoteTapSchema';

const prefix = 'manual-history:' + localConversationMemoryIdPrefix;
const manualId = (id: string) =>
  id.startsWith(prefix) ? id.slice('manual-history:'.length) : undefined;

export async function readRecentManualMemoryStamps(
  tx: SqlExecutor,
  rows: readonly RecentMaterialRow[],
) {
  const eligible = rows.flatMap(row => {
    const id = row.origin === 'memory' ? manualId(row.id) : undefined;
    return id && row.key === 'memory:' + id ? [{ id, row }] : [];
  });
  if (!eligible.length) return [];
  const cookie = await readRecentManualNoteTapCookie(tx);
  if (cookie === undefined) return [];
  const stamps = await readRecentManualNoteTipStamps(
    tx,
    eligible.map(({ id }) => id),
  );
  return eligible.map(({ id, row }) => ({
    row,
    stamp: stamps.get(id),
    cookie,
  }));
}

export async function verifyRecentManualMemory(
  tx: SqlExecutor,
  input: { id: string; cookie: number; stamp: string },
  current: () => boolean,
) {
  const id = manualId(input.id);
  if (
    !id ||
    !current() ||
    !(await sameSchemaCookie(
      tx,
      input.cookie,
      await readRecentManualNoteTapCookie(tx),
    )) ||
    !current()
  )
    return false;
  return (
    (await readRecentManualNoteTipStamps(tx, [id])).get(id) === input.stamp &&
    current()
  );
}

export async function readRecentManualCorrection(
  tx: SqlExecutor,
  before: { id: string; cookie: number; stamp: string },
  successorId: string,
  current: () => boolean,
) {
  const original = manualId(before.id);
  const successor = manualId(successorId);
  if (
    !original ||
    !successor ||
    original === successor ||
    !current() ||
    !(await sameSchemaCookie(
      tx,
      before.cookie,
      await readRecentManualNoteTapCookie(tx),
    )) ||
    !current()
  )
    return;
  const next = await readRecentManualNoteCorrectionStamp(
    tx,
    original,
    before.stamp,
    successor,
  );
  if (next && current())
    return { id: successorId, cookie: before.cookie, stamp: next };
}
