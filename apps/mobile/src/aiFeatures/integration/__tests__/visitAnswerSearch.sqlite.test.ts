import type { AiFeatureLocalData } from '../localData';
import { createArtifactSourceTool } from '../artifactSourceTool';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationArtifactTool } from '../conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRetainedVisitTurnFixture } from '../testSupport/visitConversationParityFixture';

const { signal } = new AbortController();

/** Text Conversation beside a stored Visit Questions answer that cites a meal
 * or a sent photo: its search of earlier AI results and its source tool. */
async function textConversation(kind: 'meal' | 'photo') {
  const fx = await createRetainedVisitTurnFixture(kind);
  await fx.storage.append({
    id: 'earlier-turn',
    sessionId: 'visit-session',
    createdAt: '2026-12-06T00:00:00.000Z',
    status: 'complete',
    providerId: 'synthetic',
    modelId: 'synthetic-model',
    question: '두통을 정리해 주세요',
    answer: '이전 두통 정리',
    sources: [],
    citations: [],
  });
  const data: AiFeatureLocalData = {
    ...fx.data,
    findIdentifiers: async () => [],
    conversationArtifactDiscovery: async registry =>
      createConversationArtifactDiscovery({
        database: fx.f.archive,
        storage: fx.storage,
        registry,
        data,
      }),
  };
  const registry = new LocalEvidenceReferenceRegistry();
  const run = (
    tool: ReturnType<typeof createConversationArtifactTool>,
    input: { readonly [key: string]: string },
  ) =>
    tool.search({
      operationRunId: 'text-conversation',
      operationKey: 'read',
      input,
      allowedScope: { sourceKinds: [tool.sourceKind] },
      resultLimit: 8,
      maxPayloadBytes: 64 * 1024,
      signal,
    });
  return {
    fx,
    async search(query: string) {
      const batch = await run(createConversationArtifactTool(data, registry), {
        query,
      });
      if ('status' in batch) throw new Error('Unexpected consent result.');
      return batch.items.map(item => item.content);
    },
    openSource: (evidenceId: string) =>
      run(createArtifactSourceTool('personal_record', data, registry), {
        evidenceId,
      }),
  };
}

/** The private text behind each citation: a menu name and a description. */
const cited = { meal: '김치찌개', photo: '손등의 붉은 부위' } as const;

describe.each(['meal', 'photo'] as const)(
  'a stored Visit Questions answer that cites a %s',
  kind => {
    test('does not end the search of another feature', async () => {
      const { fx, search } = await textConversation(kind);
      try {
        const found = await search('두통');
        expect(found).toHaveLength(1);
        expect(found[0]).toContain('이전 두통 정리');
      } finally {
        fx.f.close();
      }
    });

    test('is found by its question and answer, never by what it cites', async () => {
      const { fx, search, openSource } = await textConversation(kind);
      try {
        const text = cited[kind];
        expect(fx.cited.content).toContain(text);
        expect(await search(text)).toEqual([]);
        expect(await search('진료 질문을')).toHaveLength(1);
        const [answer] = await search('준비했어요');
        expect(answer).toContain('준비했어요');
        expect(answer).not.toContain(text);
        // No ID, disclosed or guessed, opens the meal or the photo.
        for (let id = 1; id <= 200; id++) {
          const opened = await openSource(`e${id}`).catch(() => undefined);
          expect(JSON.stringify(opened ?? null)).not.toContain(text);
        }
      } finally {
        fx.f.close();
      }
    });
  },
);
