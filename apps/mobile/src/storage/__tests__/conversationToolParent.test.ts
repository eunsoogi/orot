import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { hasOutdatedToolPeriod } from '../outdatedToolPeriod';
import { createResearchArtifactStorage } from '../researchArtifactStorage';

test('removing a generated conversation parent deletes an unfinished tool result and fences a late callback', async () => {
  await withMigratedDatabase(async connection => {
    const storage = createConversationArtifactStorage(connection.database);
    const generation = await storage.currentGeneration();
    await storage.createSession('parent', generation);
    await storage.createSession('child', generation);
    const parent = {
      id: 'parent-turn',
      sessionId: 'parent',
      createdAt: '2026-11-06T00:00:00.000Z',
      providerId: 'provider',
      modelId: 'model',
      status: 'complete' as const,
      question: 'question',
      answer: 'answer',
      sources: [],
      citations: [],
    };
    await storage.append(parent);
    const revision = fingerprint(parent);
    const projected = {
      sourceKind: 'generated_artifact' as const,
      sourceId: parent.id,
      sourceRevision: revision,
      evidenceId: parent.id,
      evidenceRevision: revision,
    };
    const source = {
      kind: 'generated_conversation' as const,
      id: parent.id,
      revision,
      reference: {
        ...projected,
        locator: { kind: 'generated_artifact', type: 'conversation_turn' },
        effectiveTime: null,
        reviewState: 'unknown' as const,
      },
    };
    const input = {
      sessionId: 'child',
      messageId: 'unfinished',
      createdAt: parent.createdAt,
      sessionVersion: 0,
      event: {
        version: 1 as const,
        operationRunId: 'run',
        callId: 'call',
        toolName: 'search',
        order: 1,
        status: 'completed' as const,
        inputSummary: { sourceKind: 'generated_artifact' as const },
        resultSummary: { referenceCount: 1 },
        sources: [projected],
      },
      dependencies: [
        {
          ...source,
          privateExtra: 'SECRET_RAW_OUTPUT',
          reference: {
            ...source.reference,
            hiddenReasoning: 'SECRET_RAW_REASONING',
            locator: { ...source.reference.locator, query: 'SECRET_RAW_QUERY' },
          },
        },
      ],
    };
    await storage.appendToolEvent(input);
    expect(
      JSON.stringify(
        (
          await connection.database.execute(
            'SELECT sources_json FROM conversation_tool_lineage',
          )
        ).rows,
      ),
    ).not.toMatch(/SECRET_RAW_/);
    // A damaged saved dependency has no changed period. Keep the actual event
    // and parent stored while changing only the dependency digest, as a corrupt
    // archived lookup could. Its refusal must not be silently skipped.
    const damaged = fingerprint('damaged-synthetic-parent');
    // Keep the event and lineage structurally consistent so the source check,
    // rather than the decoder, observes the wrong digest.
    const replaceRevision = async (from: string, to: string) => {
      await connection.database.execute(
        'UPDATE conversation_tool_lineage SET sources_json=replace(sources_json, ?, ?)',
        [from, to],
      );
      await connection.database.execute(
        'UPDATE conversation_tool_events SET event_json=replace(event_json, ?, ?)',
        [from, to],
      );
    };
    await replaceRevision(revision, damaged);
    const snapshot = await storage.readToolTurnsSnapshot('child');
    expect(snapshot.items).toEqual([]);
    expect(snapshot.unavailable).toEqual([
      {
        messageId: 'unfinished',
        createdAt: parent.createdAt,
        reason: 'source_unavailable',
      },
    ]);
    await expect(storage.readToolTurns('child')).rejects.toThrow(
      'The generated conversation changed or was removed.',
    );
    await expect(
      hasOutdatedToolPeriod(connection.database, [
        {
          ...source,
          revision: damaged,
          reference: {
            ...source.reference,
            sourceRevision: damaged,
            evidenceRevision: damaged,
          },
        },
      ]),
    ).resolves.toBe(false);
    await replaceRevision(damaged, revision);
    expect(await storage.readToolTurns('child')).toHaveLength(1);
    await storage.deleteSession('parent');
    expect(await storage.readToolTurns('child')).toEqual([]);
    await expect(storage.appendToolEvent(input)).rejects.toThrow();
  });
});

test('removing a generated research parent removes tool-only descendants', async () => {
  await withMigratedDatabase(async connection => {
    const storage = createConversationArtifactStorage(connection.database);
    await storage.createSession('session', await storage.currentGeneration());
    const research = createResearchArtifactStorage(connection.database);
    const generation = await research.currentGeneration();
    await research.append(
      [
        {
          createdAt: '2026-11-06T00:00:00.000Z',
          originFeature: 'medical_literature',
          providerId: null,
          modelId: null,
          source: {
            kind: 'publication',
            title: 'Synthetic',
            url: 'https://europepmc.org/article/MED/123',
            status: 'historical_snapshot',
            retrievedAt: '2026-11-06T00:00:00.000Z',
          },
          generatedText: null,
        },
      ],
      generation,
    );
    const revision = fingerprint(await research.read(1));
    const projected = {
      sourceKind: 'generated_artifact' as const,
      sourceId: 'research-1',
      evidenceId: 'research-1',
      sourceRevision: revision,
      evidenceRevision: revision,
    };
    const reference = {
      ...projected,
      locator: { kind: 'generated_artifact', type: 'research_publication' },
      effectiveTime: null,
      reviewState: 'unknown' as const,
    };
    const input = {
      sessionId: 'session',
      messageId: 'unfinished',
      createdAt: '2026-11-06T00:00:00.000Z',
      sessionVersion: 0,
      event: {
        version: 1 as const,
        operationRunId: 'run',
        callId: 'call',
        toolName: 'search',
        order: 1,
        status: 'completed' as const,
        inputSummary: { sourceKind: 'generated_artifact' as const },
        sources: [projected],
      },
      dependencies: [
        {
          kind: 'generated_research' as const,
          id: 'research-1',
          revision,
          reference,
        },
      ],
    };
    await storage.appendToolEvent(input);
    await research.remove(1);
    expect(await storage.readToolTurns('session')).toEqual([]);
    await expect(storage.appendToolEvent(input)).rejects.toThrow();
  });
});
