import '../../../test-support/mocks/conversationExecution';
import { continueArtifactSearch } from '../../aiFeatures/integration/continueArtifactSearch';
import { createConversationArtifactTool } from '../../aiFeatures/integration/conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createResearchArtifactTool } from '../../aiFeatures/integration/researchArtifactTool';
import { createSummaryArtifactTool } from '../../conversationTools/summaryArtifactTool';
import { saveOtherRecord } from '../testSupport/savedReportOverTwoRecords';
import { withSavedReports } from '../testSupport/savedReportsOverOneRecord';
import {
  generated,
  result,
  saveResearch,
  session,
  type Fixture,
} from '../testSupport/savedResearchOverOneRecord';
import {
  saveNamedSummary,
  searchPages,
  sharedWord,
} from '../testSupport/savedResultsInSearch';

/** Save matching answers, research, and summaries where two results reach the
 * same record directly and through another generated result, plus one unrelated result. */
async function saveSharedAndUnrelatedResults(f: Fixture) {
  const other = await saveOtherRecord(f);
  const { research, source: researchSource } = await saveResearch(f);
  const answerSource = generated(
    'generated_conversation',
    'typed',
    'conversation_turn',
    await f.storage.read('typed'),
  );
  for (const [name, input] of [
    ['record', f.personal],
    ['research', researchSource],
    ['unrelated', other],
  ] as const) {
    await f.save(`answer-${name}`, {
      answer: `${sharedWord} answer over ${name}`,
      sources: [input],
      citations: [input.reference],
    });
    await saveNamedSummary(f, `summary-${name}`, input);
  }
  const researchIds: Record<string, string> = {};
  for (const [name, input] of [
    ['record', f.personal],
    ['answer', answerSource],
    ['unrelated', other],
  ] as const) {
    const [id] = await research.append(
      [
        {
          ...result([input]),
          requestKey: `shared-${name}`,
          generatedText: `${sharedWord} research over ${name}`,
        },
      ],
      await research.currentGeneration(),
      undefined,
      session,
    );
    researchIds[name] = `research-${id}`;
  }
  return researchIds;
}

test('conversation search returns both results reaching one record in different ways and an unrelated result', () =>
  withSavedReports(saveSharedAndUnrelatedResults, async ({ data }) => {
    const expected = ['answer-unrelated', 'answer-research', 'answer-record'];
    const idsOf = async (referenceOnly: boolean) =>
      (
        await searchPages(data, (local, registry) =>
          createConversationArtifactTool(local, registry, { referenceOnly }),
        )
      ).flatMap(page => page.ids);
    expect(await idsOf(false)).toEqual(expected);
    expect(await idsOf(true)).toEqual(expected);
    // Screen continuation on the second page also keeps valid results intact.
    Object.assign(data, {
      findIdentifiers: async () => [],
      loadStaleArtifacts: async () => [],
    });
    const registry = new LocalEvidenceReferenceRegistry();
    let nextCursor: string | null = null;
    const first = createConversationArtifactTool(data, registry, {
      scope: 'cont',
      referenceOnly: true,
      onPage: (_q, cursor) => {
        nextCursor = cursor;
      },
    });
    const page1 = await first.search({
      operationRunId: 'run',
      operationKey: 'search',
      input: { query: sharedWord },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 1,
      maxPayloadBytes: 20_000,
      signal: new AbortController().signal,
    });
    if ('status' in page1) throw new Error('Unexpected consent result.');
    const continued = await continueArtifactSearch({
      data,
      registry,
      scope: 'cont',
      continuation: {
        query: sharedWord,
        cursor: nextCursor!,
        catalog: 'conversation',
      },
      signal: new AbortController().signal,
      onContinuation: () => {},
    });
    expect(continued.status).toBe('answer');
    if (continued.status === 'answer')
      expect(
        continued.citations.map(ref => registry.resolve(ref)?.sourceId),
      ).toEqual(['answer-research', 'answer-record']);
  }));

test('research and summary searches return both results reaching one record in different ways and an unrelated result', async () => {
  let ids: Record<string, string> = {};
  await withSavedReports(
    async f => {
      ids = await saveSharedAndUnrelatedResults(f);
    },
    async ({ data }) => {
      expect(
        (await searchPages(data, createResearchArtifactTool)).flatMap(
          page => page.ids,
        ),
      ).toEqual([ids.unrelated, ids.answer, ids.record]);
      expect(
        (await searchPages(data, createSummaryArtifactTool)).flatMap(
          page => page.ids,
        ),
      ).toEqual(['summary-unrelated', 'summary-research', 'summary-record']);
    },
  );
});

test.each(['deleted', 'changed', 'closed'] as const)(
  'when one matching result is %s before search, unrelated results are still returned',
  async state => {
    let ids: Record<string, string> = {};
    await withSavedReports(
      async f => {
        ids = await saveSharedAndUnrelatedResults(f);
        if (state === 'deleted') {
          await f.repository.delete('health_observation', f.inside.id);
        } else if (state === 'changed') {
          await f.repository.put('health_observation', {
            ...f.inside,
            ingestedAt: '2026-10-06T00:00:00Z',
          });
        } else {
          for (const id of ['answer-record', 'typed'])
            await f.db.execute(
              "INSERT INTO conversation_artifact_withdrawn_sources (artifact_id, record_kind, record_id) VALUES (?, 'health_observation', ?)",
              [id, f.inside.id],
            );
        }
      },
      async ({ data }) => {
        const found = async (tool: Parameters<typeof searchPages>[1]) =>
          (await searchPages(data, tool)).flatMap(page => page.ids);
        const [answers, research, summaries] = [
          await found(createConversationArtifactTool),
          await found(createResearchArtifactTool),
          await found(createSummaryArtifactTool),
        ];
        expect(answers).toContain('answer-unrelated');
        expect(answers).not.toContain('answer-record');
        expect(research).toContain(ids.unrelated);
        expect(summaries).toContain('summary-unrelated');
        if (state !== 'closed') {
          expect(answers).not.toContain('answer-research');
          expect(research).not.toContain(ids.record);
          expect(research).not.toContain(ids.answer);
          expect(summaries).not.toContain('summary-record');
          expect(summaries).not.toContain('summary-research');
        } else {
          expect(answers).toContain('answer-research');
          expect(research).toContain(ids.record);
          expect(research).not.toContain(ids.answer);
        }
      },
    );
  },
);

test('research search goes on after a deletion during search, and a reader error stays an error', async () => {
  let ids: Record<string, string> = {};
  await withSavedReports(
    async f => {
      ids = await saveSharedAndUnrelatedResults(f);
    },
    async ({ data, research }) => {
      let mutated = false;
      Object.assign(data, {
        findIdentifiers: async () => {
          if (!mutated) {
            mutated = true;
            await research.remove(
              Number(ids.unrelated!.replace('research-', '')),
            );
          }
          return [];
        },
      });
      const pages = await searchPages(data, createResearchArtifactTool);
      expect(mutated).toBe(true);
      expect(pages.flatMap(page => page.ids)).toContain(ids.unrelated);
    },
  );
  await withSavedReports(saveSharedAndUnrelatedResults, async ({ data }) => {
    Object.assign(data, {
      findIdentifiers: async () => [],
      loadStaleArtifacts: async () => [],
    });
    const registry = new LocalEvidenceReferenceRegistry();
    const originalAdd = registry.add.bind(registry);
    let injected = false;
    jest.spyOn(registry, 'add').mockImplementation(input => {
      if (!injected && input.reference.sourceKind === 'generated_artifact') {
        injected = true;
        return originalAdd({
          ...input,
          validate: async () => {
            throw new Error('Synthetic reader failure.');
          },
        });
      }
      return originalAdd(input);
    });
    const tool = createResearchArtifactTool(data, registry);
    await expect(
      tool.search({
        operationRunId: 'run',
        operationKey: 'search',
        input: { query: sharedWord },
        allowedScope: { sourceKinds: ['generated_artifact'] },
        resultLimit: 8,
        maxPayloadBytes: 200_000,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('Research discovery scope is unavailable.');
  });
});
