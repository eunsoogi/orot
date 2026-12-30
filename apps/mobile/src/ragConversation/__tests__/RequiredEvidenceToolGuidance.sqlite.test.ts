import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import type { ApiHttpStreamPacket } from '../../providers/apiKey/apiKeyProviderTypes';
import {
  jsonBody,
  syntheticApiHttp,
} from '../../providers/apiKey/testSupport/syntheticApiHttp';
import {
  streamFrame,
  textFrames,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';

// The complete path finishes the answer, then forces a lookup with the full
// request. The stream path stops at the closed answer kind and sends only the
// lookup. Both must reject a reply that still skips the read.
test.each(['complete', 'stream'] as const)(
  'a valid Claude answer skipping the forced evidence lookup restores the prompt and saves no artifact (%s)',
  async path => {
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
    const answer = JSON.stringify({
      type: 'result',
      value: { answerKind: 'grounded', answer: withheld, a2uiFrames: [] },
      citations: [],
    });
    const streamed = path === 'stream';
    const http = syntheticApiHttp(
      ...(streamed ? [] : [response(answer), response(withheld)]),
    );
    const kindEnd = answer.indexOf('"grounded"') + '"grounded",'.length;
    const streams: unknown[] = [];
    let stopped = false;
    const descriptor = apiKeyProviders.find(
      item => item.id === 'anthropic-api',
    )!;
    const adapter = createApiKeyLanguageModelProvider({
      descriptor,
      modelId: 'synthetic',
      catalogModel: {
        id: 'synthetic',
        displayName: 'Synthetic',
        reportOutputMaximum: 23_456,
      },
      modelDisplayName: 'Synthetic',
      requestKey: async () => 'synthetic-key',
      transport: http.transport,
      // The withheld prose follows the closed kind in a separate frame. The
      // stop must return this iterator before that frame is read.
      async *streamTransport(request): AsyncGenerator<ApiHttpStreamPacket> {
        streams.push(jsonBody(request));
        // The forced lookup has an output limit too, so it streams as well.
        if (streams.length > 1) {
          for (const frame of textFrames('anthropic-api', [withheld]))
            yield streamFrame(frame);
          yield { type: 'end' };
          return;
        }
        let ended = false;
        try {
          const chunks = [answer.slice(0, kindEnd), answer.slice(kindEnd)];
          for (const frame of textFrames('anthropic-api', chunks))
            yield streamFrame(frame);
          yield { type: 'end' };
          ended = true;
        } finally {
          stopped = !ended;
        }
      },
    });
    const provider = streamed ? adapter : { ...adapter, stream: undefined };
    const generate = jest.spyOn(provider, 'generate');
    const stream = jest.spyOn(adapter, 'stream');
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
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
      },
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
      const state = sessions
        .getSnapshot()
        .sessions.find(item => item.id === id)!;
      expect(generate).toHaveBeenCalledTimes(streamed ? 0 : 2);
      const forced = streamed ? stream : generate;
      expect(forced.mock.calls.at(-1)?.[0].toolChoice).toBe('required');
      expect(streams).toHaveLength(streamed ? 2 : 0);
      expect(stopped).toBe(streamed);
      expect(http.requests).toHaveLength(streamed ? 0 : 2);
      const lookup = streamed ? streams[1] : jsonBody(http.requests.at(-1));
      expect(lookup).toMatchObject({
        tools: [{ name: tool.id, strict: true }],
      });
      if (streamed)
        expect(JSON.stringify(lookup)).not.toMatch(/output_config|answerKind/u);
      else expect(lookup).toMatchObject({ tool_choice: { type: 'auto' } });
      expect(search).not.toHaveBeenCalled();
      expect(validated).not.toHaveBeenCalled();
      expect(state.draft).toBe(question);
      expect(JSON.stringify(state.messages)).not.toContain(withheld);
      expect(await storage.listCompletionIdentities()).toEqual([]);
      expect(
        (
          await database.database.execute(
            'SELECT id FROM conversation_artifacts',
          )
        ).rows,
      ).toEqual([]);
      expect(state.error).toBe(
        '답변에 필요한 자료를 확인하지 못했어요. 질문을 다시 보내 주세요.',
      );
    } finally {
      sessions.dispose();
      database.close();
    }
  },
);
