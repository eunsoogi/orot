import '../../../test-support/mocks/conversationExecution';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { LocalActionTool } from '@orot/agent-runtime';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { ownsCanonicalHealthPromptEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { ConversationScreen } from '../ConversationScreen';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { runRagConversationTurn } from '../service';
import { optInRoutedPossibilityAliasCorrection } from '../routedPossibilityVersions';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import { submitPossibilityFixture } from '../testSupport/semanticPossibilityBookmarkFixture';
import {
  answer,
  input,
} from '../testSupport/structuredPossibilityReportFixture';

jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

const marker = 'REJECTED-SYNTHETIC-BODY-ONLY';
const refusal = 'Synthetic safety refusal';
const modes = [
  'corrected',
  'repeated-invalid',
  'refused',
  'other-shape',
] as const;

function complete(
  evidenceId: string,
  body: typeof answer | string,
  guided = true,
) {
  const value: JsonObject = {
    type: 'result',
    value: { answerKind: 'grounded', answer: body },
    citations: [evidenceId],
  };
  return providerSuccess<LanguageModelResponse>({
    text: JSON.stringify(value),
    ...(guided ? { structuredOutput: value } : {}),
    finishReason: 'complete',
    toolCalls: [],
  });
}

function withRejectedExample(request: LanguageModelRequest) {
  return request.messages.some(
    message =>
      message.role === 'assistant' &&
      typeof message.content === 'string' &&
      message.content.includes(marker),
  );
}

/** Exercise the real composer, scoped report validator and shared correction dispatch. */
test.each(modes)(
  'the mounted report keeps current evidence on %s',
  async mode => {
    const f = await healthContextFixture();
    const base = fixture();
    const action: LocalActionTool = {
      id: 'synthetic-report-history-action',
      version: '1',
      description:
        'Synthetic guarded local action; do not execute in this fixture.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      parseInput: () => undefined,
      authorize: jest.fn(async () => false),
      execute: jest.fn(async () => ({
        items: [],
        coverage: [],
        conflicts: [],
      })),
    };
    const { item, registry } = f;
    const chunk = registry.toSearchChunk(item, 'synthetic scoped evidence', {
      status: 'unreviewed',
    });
    const requests: LanguageModelRequest[] = [];
    const invalidBody = {
      ...answer,
      observations: `${item.evidenceId} ${marker}`,
    };
    const generate = jest.fn(async (request: LanguageModelRequest) => {
      requests.push(request);
      if (mode === 'refused')
        return providerFailure({
          code: 'safety_refusal',
          message: refusal,
          retryable: false,
        });
      if (mode === 'other-shape' && requests.length === 1)
        return complete(item.evidenceId, marker, false);
      return complete(
        item.evidenceId,
        requests.length === 1 || mode === 'repeated-invalid'
          ? invalidBody
          : answer,
      );
    });
    const provider = apple.provider;
    const submitted = jest.fn<
      ReturnType<ConversationScreenProps['onSend']>,
      Parameters<ConversationScreenProps['onSend']>
    >((question, previousMessages, signal) =>
      runRagConversationTurn(
        optInRoutedPossibilityAliasCorrection({
          ...base.options,
          question,
          entryIntent: 'possibilities',
          explicitPossibilityChoice: true,
          previousMessages,
          loadCurrentEvidence: async () => ({
            batch: {
              items: [item],
              coverage: [
                {
                  sourceKind: 'personal_record',
                  searchedSourceIds: [item.sourceId],
                  returnedCount: 1,
                  resultLimit: 1,
                  gaps: [],
                  truncated: false,
                },
              ],
              conflicts: [],
            },
            chunks: [chunk],
          }),
          rag: { search: jest.fn(async () => [{ chunk, score: 1 }] as never) },
          proveCanonicalHealthPromptEvidence: row =>
            ownsCanonicalHealthPromptEvidence(registry, row),
          resolveLocalEvidenceIdentity: reference =>
            registry.resolve(reference),
          workflow: {
            ...base.options.workflow,
            actions: [action],
            provider: {
              ...provider,
              capabilities: {
                ...provider.capabilities,
                streaming: false,
                structuredOutput: true,
                toolCalling: true,
                contextWindowTokens: 8192,
              },
              generate,
            },
            execution: {
              ...base.options.workflow.execution,
              providerId: provider.id,
              modelId: apple.modelId,
              allowedScope: { sourceKinds: ['personal_record'] },
              budget: {
                ...base.options.workflow.execution.budget,
                contextProfile: 'analysis_8k',
                contextWindowTokens: 8192,
                nativeContextAdmission: true,
              },
            },
            revalidateEvidence: (references, currentSignal) =>
              registry.revalidateEvidence(references, currentSignal),
          },
        }),
        { signal },
      ),
    );
    const open = jest.fn();
    const mounted = await render(
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={open}
        onSend={submitted}
      />,
    );
    try {
      await submitPossibilityFixture(input.request);
      await waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
      const result = await submitted.mock.results[0]!.value;
      expect(generate).toHaveBeenCalledTimes(mode === 'refused' ? 1 : 2);
      expect(action.authorize).not.toHaveBeenCalled();
      expect(action.execute).not.toHaveBeenCalled();
      expect(screen.queryByText(new RegExp(marker))).toBeNull();
      if (mode === 'refused' || mode === 'repeated-invalid') {
        expect(result.status).not.toBe('answer');
        expect(screen.queryByText(answer.observations)).toBeNull();
        expect(screen.queryAllByLabelText(/원문 근거 열기/u)).toHaveLength(0);
      } else {
        expect(await screen.findByText(answer.observations)).toBeTruthy();
        const [source] = screen.getAllByLabelText(/원문 근거 열기/u);
        await fireEvent.press(source!);
        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0]?.[0]).toMatchObject({
          evidenceId: item.evidenceId,
          sourceId: item.sourceId,
          evidenceRevision: item.evidenceRevision,
          sourceRevision: item.sourceRevision,
          locator: item.locator,
        });
      }
      if (mode === 'refused' || mode === 'repeated-invalid') return;
      const correction = requests[1]!;
      if (mode === 'other-shape') {
        expect(withRejectedExample(correction)).toBe(true);
        return;
      }
      const wire = serializeAppleRequest(correction, 8192);
      expect(wire.mode).toBe('structured');
      expect(wire.schema).toBeDefined();
      expect(wire.toolNames).toEqual([]);
      expect(wire.prompt).toContain(item.evidenceId);
      expect(wire.prompt).toMatch(/exact evidence IDs only in citations/i);
      expect(withRejectedExample(correction)).toBe(false);
      expect(wire.prompt).not.toContain(marker);
    } finally {
      await mounted.unmount();
      f.close();
    }
  },
);
