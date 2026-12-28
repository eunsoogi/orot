import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import type { ArtifactContinuation } from '../../../ragConversation/artifactContinuation';
import { withSavedReports } from '../../../storage/testSupport/savedReportsOverOneRecord';
import type { Opened } from '../../../storage/testSupport/readersOfVisitAnswer';
import {
  answerId as id,
  named,
  opening,
  saveVisitAnswer,
  visitAnswerStates,
  wordOf,
} from '../../../storage/testSupport/visitAnswerWithFiveQuestions';
import { continueArtifactSearch } from '../continueArtifactSearch';
import { createConversationArtifactTool } from '../conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import { restoreConversationSessionTurns } from '../restoreConversationSessionTurns';
import { closedAnswerData } from '../testSupport/closedAnswerRoutes';

const { signal } = new AbortController();
const question = 'Synthetic zebra request';
const scope = 'conversation';

function open({ database: db, storage }: Opened) {
  const registry = new LocalEvidenceReferenceRegistry();
  const data = {
    ...closedAnswerData({ db, storage } as never),
    loadStaleArtifacts: async () => [],
  } as AiFeatureLocalData;
  /** The search that the app offers a model. */
  async function search(query: string, limit: number) {
    const pages: ArtifactContinuation[] = [];
    const result = await createConversationArtifactTool(data, registry, {
      scope,
      onPage: (text, cursor) => {
        if (cursor)
          pages.push({ query: text, cursor, catalog: 'conversation' });
      },
    }).search({
      operationRunId: 'run',
      operationKey: 'search',
      input: { query },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: limit,
      maxPayloadBytes: 20 * 1024,
      executionLimits: 'unbounded',
      signal,
    });
    if ('status' in result) throw new Error('The search was refused.');
    return { result, continuation: pages[0] };
  }
  /** "Next page" on the conversation screen, after a page of one answer. */
  async function nextPage(query: string) {
    const { continuation } = await search(query, 1);
    const outcome = await continueArtifactSearch({
      data,
      registry,
      scope,
      continuation: continuation!,
      signal,
      onContinuation: () => {},
    });
    if (outcome.status !== 'answer') throw new Error(outcome.status);
    return outcome;
  }
  return { registry, data, storage, search, nextPage };
}

/** Saves the answer and a newer one, so that the answer is on a later page. */
const reading = (
  change: (typeof visitAnswerStates)[number]['change'],
  verify: (opened: ReturnType<typeof open>) => Promise<void>,
) =>
  withSavedReports(
    async f => {
      await saveVisitAnswer(f, { question, initialResponse: opening });
      await f.save('newer', { createdAt: '2026-10-06T00:00:00.000Z' });
      await change(f.db);
    },
    opened => verify(open(opened)),
  );

describe.each(visitAnswerStates)('$name', ({ change, readable }) => {
  test('the next page of a search cites and opens it only while it is readable', () =>
    reading(change, async ({ registry, nextPage }) => {
      const { citations } = await nextPage('zebra');
      expect(citations.map(item => registry.resolve(item)?.sourceId)).toEqual(
        readable ? [id] : [],
      );
      for (const item of citations)
        expect(await registry.readSource(item, signal)).toMatchObject({
          status: 'available',
        });
    }));

  test('a word of it gives the same result as a word that is nowhere, unless it is readable', () =>
    reading(change, async ({ search, nextPage }) => {
      const { result: absent } = await search('nowhere', 8);
      expect(absent.items).toEqual([]);
      expect(absent.coverage[0]?.gaps).toEqual([]);
      const { result: present } = await search('zebra', 8);
      expect(present.items).toHaveLength(readable ? 1 : 0);
      if (readable) return;
      expect(present).toEqual(absent);
      expect(await nextPage('zebra')).toEqual(await nextPage('nowhere'));
    }));

  test('a read of the whole session and its restored turns hold it only while it is readable', () =>
    reading(change, async ({ registry, data, storage }) => {
      const discovery = await data.conversationArtifactDiscovery!(registry);
      const page = await discovery.readSession({
        sessionId: 'selected',
        signal,
      });
      const item = page.items.find(turn => turn.id === id);
      const left = readable ? ['q1', 'q2', 'q3', 'q4'].map(wordOf) : [];
      expect(Boolean(item)).toBe(readable);
      expect(named(item)).toEqual(left);
      expect(page.items.map(turn => turn.id)).toContain('newer');
      // An answer that counts as unavailable would hide every visit.
      expect(page.unavailableCount).toBe(0);
      const restored = await restoreConversationSessionTurns(
        { loadLocalData: async () => data, registry },
        async () => storage,
        'selected',
        signal,
      );
      expect(restored.some(turn => turn.toolMessageId === id)).toBe(readable);
      expect(restored.some(turn => turn.toolMessageId === 'newer')).toBe(true);
    }));
});
