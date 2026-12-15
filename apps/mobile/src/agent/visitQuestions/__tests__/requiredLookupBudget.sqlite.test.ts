import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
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
        id: APPLE_PROVIDER_ID,
        displayName: 'Synthetic selected model',
        capabilities: {
          inputTypes: ['text'],
          structuredOutput: true,
          toolCalling: true,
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
