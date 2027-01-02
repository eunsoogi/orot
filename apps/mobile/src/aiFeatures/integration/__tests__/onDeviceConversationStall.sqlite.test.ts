import '../testSupport/remoteConversationKeychain';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  checkpointCount,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  conversation,
  longSession,
  onDeviceModel,
  range,
} from '../testSupport/onDeviceConversationFixture';

/**
 * A saved partial summary that cannot be carried with the next turn in one
 * on-device summary request is never extended by cutting that turn. Each
 * later request makes no summary call and keeps the honest fallback (planning
 * decision 2), across reopening, instead of retrying without progress. A
 * summary too long to travel with the latest four turns is never saved.
 */
type Database = Parameters<typeof checkpointCount>[0];
const covered = async (database: Database) =>
  (
    await database.execute(
      'SELECT covered_count AS n FROM conversation_prompt_checkpoints',
    )
  ).rows.map(row => Number(row.n));

const blockedSession = (path: string, second = 1500) =>
  longSession(path, 9, n =>
    n === 1 ? '.'.repeat(1400) : n === 2 ? '.'.repeat(second) : 'ok',
  );

test('a partial summary that cannot take the next turn stays put with no further calls after reopening', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await blockedSession(path, 5000);
    try {
      const model = onDeviceModel(6100, () => '.'.repeat(900));
      await conversation(model, first).send();
      expect(model.generate).toHaveBeenCalledTimes(1);
      expect(await covered(first.fixture.database)).toEqual([1]);
    } finally {
      first.fixture.close();
    }

    const reopened = openSqliteTestDatabase(path);
    try {
      const model = onDeviceModel(6100);
      const live = conversation(model, {
        storage: createConversationArtifactStorage(reopened.database),
        session: { id: 'synthetic-session', version: 0 },
      });
      for (let send = 0; send < 3; send++) {
        await live.send();
        expect(await covered(reopened.database)).toEqual([1]);
      }
      expect(model.generate).not.toHaveBeenCalled();
      const retained = await createConversationArtifactStorage(
        reopened.database,
      ).readEligiblePromptSession(
        'synthetic-session',
        0,
        new AbortController().signal,
      );
      expect(retained?.find(turn => turn.id === 'turn-2')?.answer).toBe(
        '.'.repeat(5000),
      );
      for (const seen of live.seen) {
        // That unfit whole turn and the unusable prefix are reported, never
        // truncated or misrepresented by a fabricated summary.
        expect(seen.summary).toBeUndefined();
        expect(seen.omitted).toBe(true);
        expect(seen.turns).toEqual(range(3, 9));
      }
    } finally {
      reopened.close();
    }
  });
});

test('a short summary of the oldest turn travels with every later turn verbatim', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await blockedSession(path);
    try {
      const model = onDeviceModel(6100, () => '.'.repeat(30));
      const live = conversation(model, first);
      await live.send();
      await live.send();
      expect(model.generate).toHaveBeenCalledTimes(1);
      expect(await covered(first.fixture.database)).toEqual([1]);
      for (const seen of live.seen)
        expect(seen).toEqual({
          summary: '.'.repeat(30),
          omitted: false,
          turns: range(2, 9),
        });
    } finally {
      first.fixture.close();
    }
  });
});

test('a complete summary too long to travel with the latest four turns is never saved', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 22);
    try {
      const probe = onDeviceModel();
      await conversation(probe, first).send();
      expect(probe.generate).not.toHaveBeenCalled();
      const floor = await probe.measure(probe.measuredRequests[1]!);
      const model = onDeviceModel(floor + 1280 + 700, () => '가'.repeat(1700));
      const live = conversation(model, first);
      await live.send();
      await live.send();
      // At most one call per request; nothing unusable is published.
      expect(model.generate).toHaveBeenCalledTimes(2);
      expect(await checkpointCount(first.fixture.database)).toBe(0);
      for (const seen of live.seen) {
        expect(seen.omitted).toBe(true);
        expect(seen.turns.slice(-4)).toEqual(range(19, 22));
      }
    } finally {
      first.fixture.close();
    }
  });
});
