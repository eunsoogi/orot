import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import '../../../../test-support/mocks/safeArea';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import type { SqlDatabase } from '@orot/storage';
import { selectPossibilityCandidates } from '../../../generatedReports/selectPossibilityCandidates';
import {
  loadError,
  mountPossibilityReportScreen,
  possibilityModels,
} from '../testSupport/possibilityReportScreen';

jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
afterEach(() => jest.restoreAllMocks());

/** An earlier build closed a summary without a receipt and kept the answer
 * that was built on it. */
async function closeSourceOf(database: SqlDatabase, id: string) {
  await database.execute(
    "INSERT INTO conversation_invalid_summaries (id) VALUES ('closed-summary')",
  );
  await database.execute(
    "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, 'generated_summary', 'closed-summary')",
    [id],
  );
}
const markUnreadable = (database: SqlDatabase, id: string) =>
  database.execute('INSERT INTO conversation_invalid_parents (id) VALUES (?)', [
    id,
  ]);

test.each(possibilityModels)(
  '%s: a closed source of an earlier answer does not hide the report built on it',
  async model => {
    const feature = await mountPossibilityReportScreen(model);
    try {
      await feature.ask('shortcut', 'health', 'first');
      const text = await feature.ask('shortcut', 'memory', 'second');
      const [first] = await feature.savedIds();
      const { rows } = await feature
        .database()
        .execute(
          "SELECT record_id FROM conversation_artifact_sources WHERE artifact_id <> ? AND record_kind = 'generated_conversation'",
          [first!],
        );
      expect(rows).toEqual([{ record_id: first }]);
      await closeSourceOf(feature.database(), first!);
      const before = await feature.storedRows();
      await feature.reread();
      await feature.expectShown(text);
      await feature.reopen();
      await feature.expectShown(text);
      expect(await feature.storedRows()).toEqual(before);
    } finally {
      await feature.close();
    }
  },
);

test.each(possibilityModels)(
  '%s: a new analysis replaces the load error at once and after a restart',
  async model => {
    const feature = await mountPossibilityReportScreen(model);
    try {
      await feature.ask('shortcut', 'health', 'first');
      const [first] = await feature.savedIds();
      // The only report has a closed source of its own, so none can be read.
      await closeSourceOf(feature.database(), first!);
      const before = await feature.storedRows();
      await feature.reread();
      expect(await feature.widget().findByText(loadError)).toBeVisible();
      const text = await feature.ask('button', 'memory', 'second');
      await feature.expectShown(text);
      await feature.reopen();
      await feature.expectShown(text);
      expect((await feature.storedRows()).slice(0, 1)).toEqual(before);
    } finally {
      await feature.close();
    }
  },
);

test('the newest readable report is shown when the linked one cannot be read', async () => {
  const feature = await mountPossibilityReportScreen('apple');
  try {
    const older = await feature.ask('shortcut', 'health', 'first');
    const newer = await feature.ask('shortcut', 'health', 'second');
    await feature.expectShown(newer);
    const [first, second] = await feature.savedIds();
    await markUnreadable(feature.database(), second!);
    await feature.reread();
    await feature.expectShown(older);
    await feature.reopen();
    await feature.expectShown(older);
    await markUnreadable(feature.database(), first!);
    await feature.reread();
    expect(await feature.widget().findByText(loadError)).toBeVisible();
  } finally {
    await feature.close();
  }
});

test.each([16, 40])(
  'the one readable report is shown behind %i newer ones that cannot be read',
  async unreadable => {
    const feature = await mountPossibilityReportScreen('apple');
    try {
      const readable = await feature.ask('shortcut', 'health', 'first');
      const [row] = await feature.storedRows();
      const saved = JSON.parse(String(row!.result_json));
      for (let n = 1; n <= unreadable; n += 1) {
        const id = `closed-${n}`;
        const createdAt = new Date(
          // Rows that share a time also cross the pages the screen reads.
          Date.parse(saved.createdAt) + Math.ceil(n / 3) * 1000,
        ).toISOString();
        const { question, sessionId } = saved;
        await feature.storage().startRequest({
          id,
          question,
          sessionId,
          sessionVersion: 0,
          createdAt,
        });
        await feature.storage().append({ ...saved, id, createdAt });
        // Its own source was closed, so the row is a candidate that is refused.
        await feature
          .database()
          .execute(
            "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, 'generated_summary', 'closed-summary')",
            [id],
          );
      }
      await feature
        .database()
        .execute(
          "INSERT INTO conversation_invalid_summaries (id) VALUES ('closed-summary')",
        );
      const before = await feature.storedRows();
      expect(before).toHaveLength(unreadable + 1);
      await feature.reread();
      await feature.expectShown(readable);
      await feature.reopen();
      await feature.expectShown(readable);
      expect(await feature.storedRows()).toEqual(before);
      expect(
        await selectPossibilityCandidates(
          feature.database(),
          undefined,
          'overview',
        ),
      ).toHaveLength(16);
    } finally {
      await feature.close();
    }
  },
);
