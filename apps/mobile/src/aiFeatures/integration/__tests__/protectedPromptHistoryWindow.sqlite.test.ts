import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { fingerprint } from '../evidenceUtils';
import { apple, localData } from '../testSupport/featureServiceFixtures';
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

test('excludes retained Overview heart-rate locator kinds from prompt history and currentness checks', async () => {
  const fixture = await healthContextFixture();
  try {
    const storage = createConversationArtifactStorage(fixture.database);
    const session = { id: 'synthetic-hr-history', version: 0 };
    const generation = await storage.currentGeneration();
    await storage.createSession(session.id, generation);
    const revision = 'sha256:' + 'a'.repeat(64);
    const kinds = [
      'overview_workout_heart_rate',
      'overview_heart_rate',
      'overview_heart_rate_comparison',
    ] as const;
    async function appendTurn(
      id: string,
      second: number,
      sources: Parameters<typeof storage.append>[0]['sources'],
    ) {
      const createdAt = `2026-11-24T00:00:0${second}.000Z`;
      const row = {
        id,
        sessionId: session.id,
        createdAt,
        question: `Synthetic question ${id}`,
      };
      await storage.startRequest({ ...row, sessionVersion: 0 });
      await storage.append({
        ...row,
        providerId: apple.provider.id,
        modelId: apple.modelId,
        status: 'complete',
        answer: `Synthetic answer ${id}`,
        sources,
      });
      return { id, createdAt };
    }
    const ordinary = await appendTurn('ordinary-turn', 1, []);
    const second = { ...fixture.inside, id: 'inside-second' };
    await fixture.repository.put('health_observation', second);
    const records = [fixture.inside, second].map(record => ({
      kind: 'health_observation' as const,
      id: record.id,
      revision: fingerprint(record),
    }));
    const protectedTurns = [];
    for (let i = 0; i < kinds.length; i++) {
      const kind = kinds[i]!;
      const locator: { readonly [key: string]: string | number } =
        kind === 'overview_workout_heart_rate'
          ? { kind, version: 1, revision }
          : {
              kind,
              version: 1,
              asOf: '2026-11-24T00:00:00.000Z',
              revision,
            };
      const id = `${kind.replaceAll('_', '-')}:${revision}`;
      protectedTurns.push(
        await appendTurn(`hr-turn-${i}`, i + 2, [
          {
            reference: {
              sourceKind: 'personal_record',
              sourceId: id,
              evidenceId: id,
              sourceRevision: revision,
              evidenceRevision: revision,
              locator,
              unit: 'count/min',
              effectiveTime: null,
              reviewState: 'unknown',
            },
            records,
          },
        ]),
      );
    }
    const signal = new AbortController().signal;
    const implicit = await storage.readProtectedPromptHistoryWindow(
      session.id,
      session.version,
      [],
      signal,
    );
    expect(implicit?.turns.map(turn => turn.id)).toEqual([ordinary.id]);
    const explicit = await storage.readProtectedPromptHistoryWindow(
      session.id,
      session.version,
      [ordinary.id, ...protectedTurns.map(turn => turn.id)],
      signal,
      false,
    );
    expect(explicit?.turns.map(turn => turn.id)).toEqual([ordinary.id]);
    expect(
      await storage.protectedPromptHistoryIsCurrent(
        session.id,
        session.version,
        [ordinary],
        signal,
      ),
    ).toBe(true);
    for (const turn of protectedTurns) {
      expect(
        await storage.protectedPromptHistoryIsCurrent(
          session.id,
          session.version,
          [turn],
          signal,
        ),
      ).toBe(false);
    }
  } finally {
    fixture.close();
  }
});
