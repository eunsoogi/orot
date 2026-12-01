import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { apple, localData } from '../featureServiceFixtures';
import { loadFreshConversationDialogue } from '../freshConversationDialogue';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';

test('marks only an omitted eligible same-session turn without sending its text', async () => {
  const fixture = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(fixture.database);
    const session = { id: 'synthetic-current', version: 0 };
    const generation = await storage.currentGeneration();
    await storage.createSession(session.id, generation);
    await storage.createSession('synthetic-other', generation);
    async function append(
      id: string,
      second: number,
      status: 'complete' | 'partial',
      sessionId = session.id,
    ) {
      const row = {
        id,
        sessionId,
        createdAt: `2026-11-24T00:00:0${second}.000Z`,
        question: `Synthetic question ${id}`,
      };
      if (status === 'complete')
        await storage.startRequest({ ...row, sessionVersion: 0 });
      await storage.append({
        ...row,
        providerId: apple.provider.id,
        modelId: apple.modelId,
        status,
        answer: `Synthetic answer ${id}`,
        sources: [],
      });
    }
    for (let n = 1; n <= 4; n++) await append(`turn-${n}`, n, 'complete');
    await append('wrong-owner', 0, 'complete', 'synthetic-other');
    await append('older-partial', 0, 'partial');
    const signal = new AbortController().signal;
    const data = {
      ...localData([]).data,
      openConversationArtifactStorage: async () => storage,
    };
    const read = (implicit: boolean) =>
      loadFreshConversationDialogue(
        {
          session,
          retainedHistory: [],
          messages: [],
          registry: new LocalEvidenceReferenceRegistry(),
          data,
          signal,
        },
        implicit,
      );
    const before = await read(true);
    expect(before?.omitted).toBe(false);
    const ids = ['turn-1', 'turn-2', 'turn-3', 'turn-4'];
    expect(before?.historicalDialogueParents?.map(parent => parent.id)).toEqual(
      ids,
    );

    await append('unmounted-older', 0, 'complete');
    const selected = await read(true);
    expect(selected?.omitted).toBe(true);
    expect(selected?.priorTurns).toEqual(before?.priorTurns);
    expect(selected?.historicalDialogueParents).toEqual(
      before?.historicalDialogueParents,
    );
    expect(selected?.protectedAuthoredSources).toEqual(
      before?.protectedAuthoredSources,
    );
    expect(JSON.stringify(selected)).not.toContain('unmounted-older');
    expect(await selected?.dialogueOwnerIsCurrent?.()).toBe(true);
    expect(await read(false)).toMatchObject({
      priorTurns: [],
      omitted: false,
    });
    expect(
      await storage.readProtectedPromptHistoryWindow(
        session.id,
        session.version,
        ['turn-4'],
        signal,
      ),
    ).toMatchObject({
      hasOlderEligibleTurns: false,
      turns: [{ id: 'turn-4' }],
    });
    expect(
      await storage.readProtectedPromptHistoryWindow(
        session.id,
        session.version + 1,
        [],
        signal,
      ),
    ).toBeNull();

    await fixture.database.execute(
      'DELETE FROM conversation_artifacts WHERE id=?',
      ['unmounted-older'],
    );
    expect((await read(true))?.omitted).toBe(false);
  } finally {
    fixture.close();
  }
});
