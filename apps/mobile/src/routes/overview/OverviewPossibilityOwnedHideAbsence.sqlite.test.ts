import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { ConversationRequestAdmission } from '../../storage/conversationRequestAdmission';
import { now, openFixture } from './testSupport/overviewPossibilityFixture';

test('an owned final deletion cannot create a tombstone for a vanished exact session', async () => {
  const f = await healthContextFixture();
  try {
    const { database, storage } = await openFixture(f);
    const id = 'synthetic-owned-hide-vanished';
    const generation = await storage.currentGeneration();
    await storage.createSession(id, generation);
    let receipt: ConversationRequestAdmission | undefined;
    await storage.startRequest({
      id: 'synthetic-owned-hide-request',
      sessionId: id,
      sessionVersion: 0,
      question: '합성 질문',
      createdAt: now,
      onCommittedAdmission: value => {
        receipt = value;
      },
    });
    if (!receipt) throw new Error('Initial request did not commit.');
    const signal = new AbortController().signal;
    const owned = storage.bindHideRequest(receipt, signal, () => true);
    if (!owned) throw new Error('Missing exact owned Hide.');
    await database.execute(
      'DELETE FROM conversation_artifact_sessions WHERE id = ?',
      [id],
    );
    // The schema's DELETE trigger records genuine removals. Clear only its
    // synthetic marker to exercise a missing session with no prior marker.
    await database.execute(
      'DELETE FROM conversation_artifact_removed_sessions WHERE id = ?',
      [id],
    );
    const read = () =>
      database.execute(
        'SELECT id FROM conversation_artifact_removed_sessions WHERE id = ?',
        [id],
      );
    expect((await read()).rows).toEqual([]);
    await expect(
      storage.removeOwnedSession(id, 0, owned.generation, owned.operation),
    ).rejects.toThrow('Conversation request owner changed.');
    expect((await read()).rows).toEqual([]);
    await expect(
      storage.removeOwnedSession(id, 0, generation),
    ).resolves.toEqual([]);
    expect((await read()).rows).toEqual([{ id }]);
  } finally {
    f.close();
  }
});
