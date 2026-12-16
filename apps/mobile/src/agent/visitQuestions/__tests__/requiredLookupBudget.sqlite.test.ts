import { appleNativeFailure } from '@orot/provider-apple';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import {
  createVisitConversationTool,
  visitConversationToolId,
} from '../conversationEvidenceTool';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { VisitQuestionEvidenceItem } from '../taskContract';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  periodWindow,
  visitHealthFixture,
} from '../testSupport/healthContextFixture';
import { selectedOption } from '../testSupport/workflowFixtures';

test.each(['read', 'missing-tool'] as const)(
  'admits the bounded portable first Visit lookup and never accepts it as a final answer (%s)',
  async mode => {
    const fixture = await visitHealthFixture();
    try {
      const sent: LanguageModelRequest[] = [];
      const onToolEvent = jest.fn();
      const registerToolSource = jest.fn(
        (reference: VisitQuestionEvidenceItem) => reference,
      );
      const provider: LanguageModelProvider = {
        kind: 'language-model',
        id: 'synthetic-guided-visit',
        displayName: 'Synthetic selected model',
        capabilities: {
          inputTypes: ['text'],
          structuredOutput: true,
          toolCalling: true,
          nativeVisitToolGuidance: true,
          streaming: false,
          requestControls: ['maxOutputTokens'],
        },
        async generate(request, options) {
          sent.push(request);
          expect(options?.analysisContextWindow).toBeUndefined();
          if (mode === 'missing-tool')
            return providerSuccess({
              text: '{"type":"result","value":{"status":"needs_clarification","message":"합성 결과"},"citations":[]}',
              finishReason: 'complete',
              toolCalls: [],
            });
          return providerSuccess({
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'portable-visit-read',
                name: 'local-health-context',
                arguments: {
                  topics: ['measurements'],
                  period: { mode: 'explicit', window: periodWindow },
                },
              },
            ],
          });
        },
      };
      const selected = selectedOption(provider, 'on-device');
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        selection: selected.selection,
        providerOptions: [{ ...selected.option, contextWindowTokens: 5000 }],
        observer: { onToolEvent },
        registerToolSource,
      });
      expect(sent).toHaveLength(1);
      const opened = sent[0]!;
      expect(opened.toolChoice).toBe('required');
      expect(opened.tools?.map(tool => tool.name)).toEqual([
        'local-health-context',
        'visit-question-personal-record-search',
        'visit-question-reviewed-memory-search',
      ]);
      expect(opened.responseFormat).toBeUndefined();
      expect(JSON.stringify(opened.messages)).toContain('appointmentContext');
      expect(JSON.stringify(opened.messages)).not.toContain(
        'App-owned clarification questions',
      );
      if (mode === 'read') {
        // The valid lookup is still executed; an unaffordable answer cannot be
        // presented as an apparently finished report.
        expect(result.status).toBe('budget_exceeded');
        expect(registerToolSource).toHaveBeenCalledTimes(1);
      } else {
        expect(result).toMatchObject({
          status: 'unavailable',
          providerErrorCode: 'required_tool_missing',
        });
        expect(registerToolSource).not.toHaveBeenCalled();
      }
    } finally {
      fixture.close();
    }
  },
);

test.each(['apple', 'shared'] as const)(
  'direct Visit admits the authoritative meal/photo period tool through %s transport',
  async transport => {
    const fixture = await visitHealthFixture();
    const readMeals = jest.fn(async () => undefined);
    const tool = createVisitConversationTool({
      photos: [],
      readMeals,
      timeZone: 'UTC',
      now: () => '2026-10-05T12:00:00.000Z',
      metadata: new Map(),
      notice: () => {},
    });
    const afterSerialization = jest.fn();
    const firstLookup = jest.fn(async (request: LanguageModelRequest) => {
      try {
        if (transport === 'apple') {
          const wire = serializeAppleRequest(request);
          expect(wire.nativeToolChoice).toBe('required');
          expect(
            wire.nativeTools.some(
              item => item.name === visitConversationToolId,
            ),
          ).toBe(true);
        }
      } catch (error) {
        return providerFailure(appleNativeFailure(error));
      }
      const offered = request.tools?.find(
        item => item.name === visitConversationToolId,
      );
      expect(offered?.inputSchema).toMatchObject({
        properties: {
          fromDate: {
            type: 'string',
          },
          toDate: {
            type: 'string',
          },
        },
        required: ['fromDate', 'toDate'],
        additionalProperties: false,
      });
      afterSerialization();
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'synthetic-meal-read',
            name: visitConversationToolId,
            arguments: { fromDate: '2026-10-02', toDate: '2026-10-03' },
          },
        ],
      });
    });
    const selected = selectedOption(
      {
        kind: 'language-model',
        id: 'synthetic-visit-date',
        displayName: 'Synthetic Visit date adapter',
        capabilities: {
          inputTypes: ['text'],
          structuredOutput: true,
          toolCalling: true,
          nativeVisitToolGuidance: true,
          streaming: false,
          requestControls: ['maxOutputTokens'],
        },
        generate: firstLookup,
      },
      'on-device',
    );
    try {
      const result = await runVisitQuestionWorkflow({
        prepared: fixture.prepared,
        directOverview: true,
        generatedTools: [tool],
        includesMeals: true,
        selection: selected.selection,
        providerOptions: [{ ...selected.option, contextWindowTokens: 5000 }],
      });
      expect(result).not.toMatchObject({
        providerErrorCode: 'unsupported_capability',
      });
      expect(afterSerialization).toHaveBeenCalledTimes(1);
      expect(readMeals).toHaveBeenCalledTimes(1);
      expect(readMeals).toHaveBeenCalledWith(
        expect.objectContaining({
          fromInclusive: '2026-10-02T00:00:00.000Z',
          toExclusive: '2026-10-04T00:00:00.000Z',
        }),
        expect.any(AbortSignal),
      );
      expect(
        tool.parseInput?.({ fromDate: '10/02/2026', toDate: '2026-10-03' }),
      ).toBeUndefined();
      expect(
        tool.parseInput?.({ fromDate: '2026-08-01', toDate: '2026-10-03' }),
      ).toBeUndefined();
    } finally {
      fixture.close();
    }
  },
);
