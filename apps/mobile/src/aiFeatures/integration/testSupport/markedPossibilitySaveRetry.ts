import type { SqlDatabase } from '@orot/storage';
import { act, waitFor } from '@testing-library/react-native';
import { selectPossibilityCandidates } from '../../../generatedReports/selectPossibilityCandidates';
import { decodeConversationArtifact } from '../../../storage/conversationArtifactCodec';
import type { mountPossibilityReportFeature } from './possibilityFollowUpRoutingFixture';

type Feature = Awaited<ReturnType<typeof mountPossibilityReportFeature>>;

/** Force an atomic insert failure without replacing the genuine save path. */
export async function failFirstMarkedPossibilitySave(feature: Feature) {
  const db = feature.database();
  await db.execute(`
    CREATE TEMP TRIGGER fail_marked_possibility_save
    BEFORE INSERT ON conversation_artifacts
    WHEN json_extract(new.result_json, '$.possibilityConversationOnly') = 1
    BEGIN SELECT RAISE(ABORT, 'Temporary marked reply fixture failure'); END
  `);
  return async () => {
    const store = feature.conversationSessions();
    const id = store.getSnapshot().activeId;
    const session = () =>
      store.getSnapshot().sessions.find(row => row.id === id);
    await waitFor(
      () => {
        expect(session()?.busy).toBe(false);
        expect(session()?.unsavedCount).toBe(1);
      },
      { timeout: 10000 },
    );
    const before = session()
      ?.messages.filter(row => row.role === 'assistant' && row.toolMessageId)
      .at(-1);
    if (!before?.toolMessageId)
      throw new Error('The failed reply did not settle.');
    expect(before.retainedTurnId).toBeUndefined();
    // The form is known before the save, so a retry never draws it again.
    expect(before.possibilityConversationOnly).toBe(true);
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    await db.execute('DROP TRIGGER temp.fail_marked_possibility_save');
    // A cancelled exact report retry or another session cannot consume this reply.
    const cancelled = new AbortController();
    cancelled.abort(null);
    const turnId = before.toolMessageId;
    const assistant = () =>
      session()?.messages.find(
        row => row.role === 'assistant' && row.toolMessageId === turnId,
      );
    const archive = feature.storage();
    const foreign = 'synthetic-unrelated-reply-session';
    await archive.createSession(foreign, await archive.currentGeneration());
    await act(async () => {
      await store.retrySave(id, {
        turnId,
        signal: cancelled.signal,
        current: () => true,
      });
      const foreignId = await store.attachExisting(
        foreign,
        0,
        '2000-01-01T00:00:00Z',
        false,
      );
      expect(foreignId).not.toBe(id);
      await store.retrySave(foreignId);
      expect(
        store.getSnapshot().sessions.find(row => row.id === foreignId)
          ?.messages,
      ).toEqual([]);
    });
    expect(session()?.unsavedCount).toBe(1);
    expect(assistant()).toEqual(before);
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    // Use the same store action the Conversation recovery control dispatches.
    await act(() => store.retrySave(id));
    await waitFor(() => expect(session()?.unsavedCount).toBe(0));
    expect(assistant()).toMatchObject({ ...before, retainedTurnId: turnId });
    expect(
      session()?.messages.filter(
        row => row.role === 'assistant' && row.toolMessageId === turnId,
      ),
    ).toHaveLength(1);
    expect((await archive.list(foreign)).items).toEqual([]);
  };
}

/** Invalid committed dispositions must not promote an archive entry. */
export async function rejectTamperedMarker(
  db: SqlDatabase,
  id: string,
  replyOnly: boolean,
) {
  const invalidMarkers = replyOnly
    ? ['false', 'null', '"unknown"']
    : ['false', 'null', '"unknown"', 'true'];
  for (const invalidMarker of invalidMarkers) {
    const {
      rows: [persisted],
    } = await db.execute(
      'SELECT result_json FROM conversation_artifacts WHERE id=?',
      [id],
    );
    const tampered = {
      ...JSON.parse(String(persisted?.result_json)),
      possibilityConversationOnly: JSON.parse(invalidMarker),
    };
    expect(decodeConversationArtifact(JSON.stringify(tampered))).toBeNull();
    // Simulate invalid persisted shape only in the owned synthetic archive.
    await db.execute(
      'UPDATE conversation_artifacts SET result_json=? WHERE id=?',
      [JSON.stringify(tampered), id],
    );
    expect(
      (await selectPossibilityCandidates(db, undefined, 'overview')).some(
        row => row.id === id,
      ),
    ).toBe(false);
  }
}
