import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { withRecordings } from '../testSupport/selectedRecordingSqliteFixture';

const mockProtection = jest.fn(async () => true);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtection,
  ),
);

it.each([
  'approved',
  'changed-after-read',
  'clinical',
  'unsupported',
  'declined',
  'recipient',
  'locked',
  'revision',
  'revoked',
  'denied',
  'retired',
  'unrevocable',
  'parent-changed',
] as const)('isolates an attached generated source when %s', mode =>
  withRecordings(async data => {
    mockProtection.mockResolvedValue(true);
    const fake = publicEvidenceFixture();
    let live = true,
      revision = true,
      approved = true,
      recipient = fake.selected.recipient;
    const generated = jest.fn<
      ReturnType<typeof fake.selected.provider.generate>,
      [LanguageModelRequest]
    >(async () =>
      providerSuccess({
        text: JSON.stringify({
          type: 'result',
          value: {
            answerKind: mode === 'clinical' ? 'grounded' : 'prior_output',
            answer: '선택한 자료의 내용입니다.',
          },
          citations: ['e1'],
        }),
        finishReason: 'complete' as const,
        toolCalls: [],
      }),
    );
    generated.mockImplementationOnce(async () =>
      providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'first',
            name: 'local-generated-artifacts',
            arguments: { query: 'selected' },
          },
        ],
      }),
    );
    const read = jest.fn(async () => {
      if (mode === 'changed-after-read') revision = false;
      return {
        type: 'symptom_summary' as const,
        sourceId: 'secret-id',
        revision: 'private-revision',
        content: 'Synthetic approved projection',
      };
    });
    const confirm = jest.fn(async () => {
      if (mode === 'recipient') recipient = 'changed';
      if (mode === 'locked') mockProtection.mockResolvedValue(false);
      if (mode === 'revision') revision = false;
      if (mode === 'retired') live = false;
      return mode !== 'declined';
    });
    const runner = jest.fn(runRagConversationTurn);
    if (mode === 'denied') fake.authorize.mockResolvedValue('renewal_required');
    if (mode === 'revoked')
      fake.authorize.mockImplementation(async () => {
        approved = false;
        return 'authorized';
      });
    const retain = jest.fn(async () => {});
    const search = jest.fn();
    const send = createRagConversationService({
      consent:
        mode === 'unrevocable'
          ? fake.consent
          : {
              ...fake.consent,
              isAuthorizationCurrent: () => approved,
              subscribeAuthorizationInvalidation: () => () => {},
            },
      queryConsent: { authorize: async () => 'authorized' },
      externalEvidence: { search: jest.fn() },
      loadLocalData: async () => ({
        ...data,
        summaryArtifactDiscovery: async () => ({
          search,
          revalidatePage: jest.fn(),
          readForModel: jest.fn(),
          read: async id =>
            id !== 'secret-id'
              ? null
              : {
                  metadata: {
                    id,
                    type: 'symptom_summary' as const,
                    inputLineage: 'complete' as const,
                    revision: 'private-revision',
                    originFeature: 'symptom_summary',
                    originSession: null,
                    eventTime: null,
                    createdAt: '2035-01-01T00:00:00Z',
                    providerId: null,
                    modelId: null,
                    completion: 'complete' as const,
                    review: 'unreviewed' as const,
                  },
                  content: {
                    hypotheses: [
                      {
                        title: 'Synthetic',
                        summary: 'unrelated hidden text',
                        uncertainty: 'unknown',
                        missingData: [],
                        supportingEvidence: [],
                        contraryEvidence: [],
                      },
                    ],
                  },
                  sourceStatus:
                    mode === 'parent-changed'
                      ? ('changed' as const)
                      : ('current' as const),
                  sources: [],
                },
        }),
      }),
      selectedAi: async () => ({
        ...fake.selected,
        recipient,
        provider: {
          ...fake.selected.provider,
          generate: generated,
          capabilities: {
            ...fake.selected.provider.capabilities,
            toolCalling: mode !== 'unsupported',
            streaming: false,
            structuredOutput: false,
          },
        },
      }),
      registry: new LocalEvidenceReferenceRegistry(),
      ragRunner: runner,
    });
    const result = await send('Read my selection', [], fake.controller.signal, {
      inputOrigin: 'composer',
      retentionSession: { id: 'synthetic-session', version: 0 },
      retentionRequestId: 'turn-1',
      retentionRequestCreatedAt: '2035-01-01T00:00:00Z',
      onRetentionCandidate: retain,
      selectedMaterial: {
        isCurrent: () => live,
        signal: fake.controller.signal,
        identity: () => ({
          sourceId: 'secret-id',
          type: 'symptom_summary',
          revision: 'private-revision',
        }),
        read,
        confirm,
        holdRevision: async () =>
          revision ? { current: () => revision, dispose: () => {} } : undefined,
      },
    });
    if (mode === 'changed-after-read') {
      expect(generated).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(generated.mock.calls)).not.toContain(
        'Synthetic approved projection',
      );
      return;
    }
    if (mode === 'clinical') {
      expect(result.status).toBe('insufficient');
      return;
    }
    if (mode !== 'approved') {
      expect(generated).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      return;
    }
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: fake.selected.recipient,
        modelId: fake.selected.modelId,
      }),
      expect.anything(),
    );
    expect(
      runner.mock.calls[0]?.[0].workflow.execution.consentScope?.dataCategories,
    ).toContain('generated_artifacts');
    expect(fake.authorize).toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining('아래 출처'),
    });
    expect(search).not.toHaveBeenCalled();
    expect(retain).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      committedRecordingCitations: {
        citations: [{ kind: 'generated_artifact' }],
      },
    });
    expect(generated.mock.calls.length).toBe(2);
    expect(JSON.stringify(generated.mock.calls[0])).not.toContain(
      'Synthetic approved projection',
    );
    expect(JSON.stringify(generated.mock.calls[1])).toContain(
      'Synthetic approved projection',
    );
    expect(JSON.stringify(generated.mock.calls)).not.toMatch(
      /secret-id|private-revision|foreign-audio|unrelated hidden text/,
    );
  }),
);
