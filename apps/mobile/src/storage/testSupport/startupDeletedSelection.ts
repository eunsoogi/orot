import type { SqlDatabase } from '@orot/storage';
import { notifyConversationVisibilityChanged } from '../conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from '../protectedReadEpoch';
import type { readStartupOverviewSavedSession } from '../startupOverviewSavedSession';

export async function verifyStartupDeletedSelection(
  database: SqlDatabase,
  id: string,
  receipt: Awaited<ReturnType<typeof readStartupOverviewSavedSession>>,
) {
  // The real final deletion has removed the row and retained only its exact
  // marker. Display admission has not moved the active model pointer.
  expect(
    (
      await database.execute(
        'SELECT id FROM conversation_artifact_sessions WHERE id = ?',
        [id],
      )
    ).rows,
  ).toEqual([]);
  expect(
    (
      await database.execute(
        'SELECT id FROM conversation_artifact_removed_sessions WHERE id = ?',
        [id],
      )
    ).rows,
  ).toEqual([{ id }]);
  expect(
    (
      await database.execute(
        'SELECT session_id FROM conversation_active_model WHERE singleton = 1',
      )
    ).rows,
  ).toEqual([{ session_id: id }]);
  expect(receipt.status).toBe('deleted-selection');
  if (receipt.status !== 'deleted-selection')
    throw new Error('Missing deleted-selection display receipt.');
  expect(receipt).not.toHaveProperty('lease');
  expect(receipt.current()).toBe(true);
  expect(await receipt.confirm()).toBe(true);
  expect(receipt.unchanged()).toBe(true);

  // The same committed-visibility event owner remains observed. The synthetic
  // repeat event invalidates handoff freshness, not the display owner.
  receipt.watchSession(id);
  notifyConversationVisibilityChanged(
    id,
    'deleted',
    protectedDatabaseOwnerIdentity(database),
  );
  expect(receipt.unchanged()).toBe(false);
  expect(receipt.current()).toBe(true);
  expect(await receipt.confirm()).toBe(true);
  receipt.retire();
  expect(receipt.current()).toBe(false);
  expect(await receipt.confirm()).toBe(false);
}
