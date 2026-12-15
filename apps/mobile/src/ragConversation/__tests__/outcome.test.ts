import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import { runRagConversationTurn } from '../service';
import type { MultiAgentRunResult } from '@orot/agent-runtime';
import { conversationFallbackOutcome } from '../../aiFeatures/integration/conversationFallbackOutcome';
import { getRagConversationFailureCopy } from '../copy';
import { failureFromWorkflow, providerFailureKind } from '../outcome';
import type { GroundedRagAnswer } from '../task';

type WorkflowFailure = Exclude<
  MultiAgentRunResult<GroundedRagAnswer>,
  { readonly status: 'result' }
>;

function failure(value: Record<string, unknown>): WorkflowFailure {
  return value as WorkflowFailure;
}

test.each([
  ['authentication_required', 'provider_authentication'],
  ['credential_unavailable', 'provider_authentication'],
  ['rate_limited', 'provider_rate_limited'],
  ['invalid_provider', 'provider_configuration'],
  ['invalid_request', 'provider_configuration'],
  ['duplicate_provider', 'provider_configuration'],
  ['unsupported_capability', 'provider_configuration'],
  ['unsupported_input', 'provider_configuration'],
  ['safety_refusal', 'provider_refused'],
  ['internal_error', 'provider_internal'],
  ['response_stalled', 'provider_answer_stalled'],
  ['malformed_response', 'provider_response_malformed'],
  ['provider_unavailable', 'provider_unavailable'],
] as const)(
  'maps provider code %s to a closed recovery category',
  (providerErrorCode, kind) => {
    const outcome = failureFromWorkflow(
      failure({
        status: 'unavailable',
        reason: 'Private provider detail must not reach UI state.',
        providerErrorCode,
        checkpoint: {},
      }),
    );

    expect(outcome).toEqual({ status: 'failure', kind });
    expect(JSON.stringify(outcome)).not.toContain('Private provider detail');
  },
);

test.each([
  ['consent_required', 'consent_required'],
  ['cancelled', 'cancelled'],
  ['invalid_output', 'validation_failed'],
  ['stale_evidence', 'stale_evidence'],
  ['budget_exceeded', 'budget_exceeded'],
  ['unavailable', 'unavailable'],
] as const)(
  'maps workflow status %s to a closed recovery category',
  (status, kind) => {
    expect(
      failureFromWorkflow(
        failure({ status, reason: 'Private workflow detail.', checkpoint: {} }),
      ),
    ).toEqual({ status: 'failure', kind });
  },
);

test('only an explicit report provider overflow gets the report overflow category', () => {
  const actual = failure({
    status: 'unavailable',
    providerErrorCode: 'context_limit',
    reason: 'Opaque synthetic provider detail',
    checkpoint: {},
  });
  expect(failureFromWorkflow(actual)).toEqual({
    status: 'failure',
    kind: 'provider_internal',
  });
  expect(failureFromWorkflow(actual, 'report')).toEqual({
    status: 'failure',
    kind: 'provider_context_limit',
  });
  expect(providerFailureKind('context_limit', 'report')).toBe(
    'provider_context_limit',
  );
  expect(providerFailureKind('internal_error', 'report')).toBe(
    'provider_internal',
  );
});

test('uses task-validated clarification copy to identify the no-evidence outcome', () => {
  expect(
    failureFromWorkflow(
      failure({
        status: 'needs_clarification',
        reason:
          'The task requires clarification before it can return a result.',
        message: 'No current evidence is available.',
        checkpoint: {},
      }),
    ),
  ).toEqual({ status: 'no_evidence' });
});

test('keeps other clarification outcomes separate and private', () => {
  const outcome = failureFromWorkflow(
    failure({
      status: 'needs_clarification',
      reason: 'Private missing-evidence details.',
      message: 'Please narrow the date range.',
      checkpoint: {},
    }),
  );

  expect(outcome).toEqual({ status: 'insufficient' });
  expect(JSON.stringify(outcome)).not.toContain(
    'Private missing-evidence details',
  );
});

test('keeps an identified internal failure distinct from an overlapping local lookup failure', () => {
  const base = {
    status: 'unavailable',
    reason: 'Synthetic failure',
    checkpoint: {},
  };
  const internal = failureFromWorkflow(
    failure({ ...base, providerErrorCode: 'internal_error' }),
  );
  if (internal.status !== 'failure') throw new Error('Unexpected outcome');
  expect(getRagConversationFailureCopy(internal.kind)).toBe(
    getRagConversationFailureCopy('unavailable'),
  );
  expect(conversationFallbackOutcome(internal, false, true)).toBeUndefined();
  expect(
    conversationFallbackOutcome(
      failureFromWorkflow(
        failure({ ...base, providerErrorCode: 'provider_unavailable' }),
      ),
      false,
      true,
    ),
  ).toBeUndefined();
  expect(
    conversationFallbackOutcome(
      failureFromWorkflow(failure(base)),
      false,
      true,
    ),
  ).toEqual({ status: 'failure', kind: 'retrieval_failed' });
});

test.each([
  ['possibilities', 'CONTEXT_LIMIT_EXCEEDED', 'provider_context_limit'],
  ['conversation', 'CONTEXT_LIMIT_EXCEEDED', 'provider_internal'],
  ['possibilities', 'GENERATION_FAILED', 'provider_internal'],
] as const)(
  'maps a closed Apple return on the %s lane: %s',
  async (entryIntent, code, kind) => {
    const f = fixture();
    const native = new FakeNativeBridge();
    const generate = jest
      .spyOn(native, 'generate')
      .mockRejectedValue(
        Object.assign(
          new Error('Private detail that mentions the context size'),
          { code },
        ),
      );
    const apple = new AppleFoundationModelsProvider(native);
    const result = await runRagConversationTurn({
      ...f.options,
      entryIntent,
      explicitPossibilityChoice: entryIntent === 'possibilities',
      workflow: {
        ...f.options.workflow,
        execution: { ...f.options.workflow.execution, providerId: apple.id },
        provider: {
          id: apple.id,
          kind: apple.kind,
          displayName: apple.displayName,
          // Exercise the real one-shot adapter with a synthetic native rejection.
          capabilities: {
            ...apple.capabilities,
            streaming: false,
            toolCalling: false,
          },
          generate: apple.generate.bind(apple),
        },
      },
    });
    expect(result).toEqual({ status: 'failure', kind });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(f.authorize).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('Private detail');
    if (result.status === 'failure' && kind === 'provider_context_limit')
      expect(getRagConversationFailureCopy(result.kind)).toContain(
        '범위를 넘었어요',
      );
  },
);

test.each([
  ['on-device', false, 'provider_context_limit'],
  ['remote', true, 'provider_internal'],
  [undefined, false, 'provider_internal'],
  ['on-device', true, 'provider_internal'],
] as const)(
  'typed analysis overflow follows processing and the selected boundary (%s, remote=%s)',
  async (processing, remoteProcessing, kind) => {
    const f = fixture();
    const provider = new InMemoryFakeLanguageModelProvider({
      id: 'synthetic-context-rejection',
      capabilities: { processing, streaming: false, toolCalling: false },
      error: {
        code: 'context_limit',
        message: 'Synthetic rejection',
        retryable: false,
      },
    });
    const send = jest.spyOn(provider, 'generate');
    const workflow = f.options.workflow;
    const result = await runRagConversationTurn({
      ...f.options,
      entryIntent: 'possibilities',
      explicitPossibilityChoice: true,
      workflow: {
        ...workflow,
        provider,
        execution: {
          ...workflow.execution,
          providerId: provider.id,
          remoteProcessing,
        },
      },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ status: 'failure', kind });
  },
);
