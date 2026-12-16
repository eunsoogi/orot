import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import {
  jsonBody,
  syntheticApiHttp,
} from '../../providers/apiKey/testSupport/syntheticApiHttp';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';

test('a valid Claude answer skipping the forced evidence lookup restores the prompt and saves no artifact', async () => {
  const database = await healthContextFixture();
  const storage = createConversationArtifactStorage(database.database);
  const question = '기록에 어떤 변화가 있었나요?';
  const withheld = 'Synthetic unsupported answer.';
  const response = (body: string) => ({
    status: 200,
    json: {
      type: 'message',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: body }],
    },
  });
  const http = syntheticApiHttp(
    response(
      JSON.stringify({
        type: 'result',
        value: { answerKind: 'grounded', answer: withheld, a2uiFrames: [] },
        citations: [],
      }),
    ),
    response(withheld),
  );
  const descriptor = apiKeyProviders.find(item => item.id === 'anthropic-api')!;
  // This guard covers the complete-response path, where the forced lookup
  // follows a finished answer. A streamed Claude answer stops earlier and is
  // covered by the ordered evidence adapter tests.
  const provider = {
    ...createApiKeyLanguageModelProvider({
      descriptor,
      modelId: 'synthetic',
      modelDisplayName: 'Synthetic',
      requestKey: async () => 'synthetic-key',
      transport: http.transport,
    }),
    stream: undefined,
  };
  const generate = jest.spyOn(provider, 'generate');
  const search = jest.fn(async () => ({
    items: [],
    coverage: [],
    conflicts: [],
  }));
  const tool: EvidenceSearchTool = {
    id: 'synthetic-evidence',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Synthetic evidence search.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
    parseInput: () => ({ query: 'synthetic' }),
    search,
  };
  const f = fixture();
  let sequence = 0;
  const sessions = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `synthetic-required-tool-${++sequence}`,
      now: () => '2035-01-01T00:00:00.000Z',
    }),
  });
  const id = sessions.getSnapshot().activeId;
  const validated = jest.fn();
  try {
    sessions.setDraft(id, question);
    await sessions.send(id, async (prompt, _history, signal, observer) =>
      runRagConversationTurn(
        {
          ...f.options,
          question: prompt,
          loadCurrentEvidence: async () => ({
            batch: { items: [], coverage: [], conflicts: [] },
            chunks: [],
          }),
          rag: { search: async () => [] },
          onValidatedEvidence: validated,
          workflow: {
            ...f.options.workflow,
            provider,
            tools: [tool],
            execution: {
              ...f.options.workflow.execution,
              providerId: provider.id,
              modelId: 'synthetic',
              allowedScope: { sourceKinds: ['personal_record'] },
            },
          },
        },
        { ...observer, signal },
      ),
    );
    const state = sessions.getSnapshot().sessions.find(item => item.id === id)!;
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1]?.[0].toolChoice).toBe('required');
    expect(http.requests).toHaveLength(2);
    expect(jsonBody(http.requests[1])).toMatchObject({
      tool_choice: { type: 'auto' },
      tools: [{ name: tool.id, strict: true }],
    });
    expect(search).not.toHaveBeenCalled();
    expect(validated).not.toHaveBeenCalled();
    expect(state.draft).toBe(question);
    expect(JSON.stringify(state.messages)).not.toContain(withheld);
    expect(await storage.listCompletionIdentities()).toEqual([]);
    expect(
      (await database.database.execute('SELECT id FROM conversation_artifacts'))
        .rows,
    ).toEqual([]);
    expect(state.error).toBe(
      '답변에 필요한 자료를 확인하지 못했어요. 질문을 다시 보내 주세요.',
    );
  } finally {
    sessions.dispose();
    database.close();
  }
});
