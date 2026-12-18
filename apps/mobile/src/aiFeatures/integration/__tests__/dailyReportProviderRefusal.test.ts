import {
  InMemoryFakeLanguageModelProvider,
  providerFailure,
  providerSuccess,
} from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import { t } from '../../../i18n';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { boundedDailyReport } from '../dailyReportDeadline';
import {
  reportDailyWorkflowFailure,
  reportFailureOutcome,
} from '../dailyReportFailureDiagnostics';
import { dailyReportFailureMessage } from '../dailyReportFailurePresentation';
import { selectDailyReportFacts } from '../dailyReportModel';

const rejected = () =>
  providerFailure({
    code: 'safety_refusal',
    message: 'Synthetic terminal classification only.',
    retryable: false,
  });

const cases = [
  ['typed buffered refusal', false, 'typed', false, 'provider_refused', 1, 0],
  [
    'throwing typed provider witness',
    false,
    'provider-sink',
    false,
    'provider_refused',
    1,
    0,
  ],
  ['typed streamed refusal', true, 'typed', false, 'provider_refused', 0, 1],
  [
    'untyped lookalike',
    false,
    'lookalike',
    false,
    'provider_unavailable',
    1,
    0,
  ],
  ['unavailable', false, 'outage', false, 'provider_unavailable', 1, 0],
  ['retired owner', false, 'retired', false, 'cancelled', 1, 0],
  ['denied consent', false, 'typed', true, 'consent_required', 0, 0],
  ['filtered completion', false, 'filtered', false, 'malformed_output', 1, 0],
  ['malformed text', false, 'malformed', false, 'malformed_output', 1, 0],
  ['valid completion', false, 'healthy', false, 'selected', 1, 0],
] as const;

// Exercise the shared adapter and model invocation without a network or native runtime.
test.each(cases)(
  'shows the exact Daily terminal state for %s without resending',
  async (
    _name,
    streaming,
    mode,
    remote,
    expected,
    expectedGenerate,
    expectedStream,
  ) => {
    let generates = 0;
    let streams = 0;
    let authorizes = 0;
    let rechecks = 0;
    const controller = new AbortController();
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: { streaming: false },
      response: {
        text: '{"indexes":[0]}',
        toolCalls: [],
        finishReason: 'complete',
      },
    });
    const original = provider.generate.bind(provider);
    const generate: LanguageModelProvider['generate'] = async (...args) => {
      generates++;
      if (mode === 'retired') {
        controller.abort();
        return rejected();
      }
      if (mode === 'typed' || mode === 'provider-sink') return rejected();
      if (mode === 'lookalike')
        throw Object.assign(new Error('Synthetic arbitrary failure.'), {
          code: 'safety_refusal',
        });
      if (mode === 'outage')
        return providerFailure({
          code: 'provider_unavailable',
          message: 'Synthetic outage.',
          retryable: true,
        });
      if (mode === 'filtered')
        return providerSuccess({
          finishReason: 'content_filtered',
          text: '',
          toolCalls: [],
        });
      if (mode === 'malformed')
        return providerSuccess({
          finishReason: 'complete',
          text: 'not JSON',
          toolCalls: [],
        });
      return original(...args);
    };
    const stream: NonNullable<LanguageModelProvider['stream']> =
      async function* () {
        streams++;
        yield providerSuccess({ type: 'text_delta' as const, text: '{' });
        yield rejected();
      };
    Object.assign(provider, {
      generate,
      stream,
      capabilities: { ...provider.capabilities, streaming },
    });
    const diagnostics: unknown[][] = [];
    const restore = installNativeModule('OrotProviderDiagnostics', {
      enabled: true,
      report: (...args: unknown[]) => {
        diagnostics.push(args);
        if (
          mode === 'provider-sink' &&
          args[0] === 'daily_report' &&
          args[1] === 'provider_error' &&
          args[2] === 'safety_refusal'
        )
          throw new Error('Synthetic failure of the optional refusal sink.');
      },
    });
    const result = await (async () => {
      try {
        return await selectDailyReportFacts({
          selected: selectedTextProvider(provider, remote),
          runId: 'synthetic-closed-test',
          facts: [{ text: 'Synthetic observation', role: 'evidence' }],
          allowAnalysis: false,
          signal: controller.signal,
          timeoutMs: null,
          deadlineContext: { stage: 'workflow', timedOut: false },
          consent: {
            authorize: async () => {
              authorizes++;
              return remote ? 'renewal_required' : 'authorized';
            },
          },
          revalidate: async () => {
            rechecks++;
            return true;
          },
        });
      } finally {
        restore();
      }
    })();
    const refusalEvents = diagnostics.filter(
      ([feature, stage, outcome]) =>
        feature === 'daily_report' &&
        stage === 'provider_error' &&
        outcome === 'safety_refusal',
    );
    expect(refusalEvents).toHaveLength(expected === 'provider_refused' ? 1 : 0);
    expect(result).toEqual(
      expected === 'selected'
        ? { status: 'selected', indexes: [0], analysis: [] }
        : { status: 'failed', code: expected },
    );
    expect([generates, streams]).toEqual([expectedGenerate, expectedStream]);
    expect([authorizes, rechecks]).toEqual(remote ? [1, 0] : [0, 1]);
  },
);

test('keeps the closed refusal reason through report status and both presentations', () => {
  expect(reportFailureOutcome('provider_refused')).toBe('safety_refusal');
  expect(dailyReportConversationFailure('provider_refused')).toEqual({
    status: 'failure',
    kind: 'provider_refused',
  });
  const copy = t('ragConversation.failureProviderRefused');
  expect(dailyReportFailureMessage('provider_refused', false)).toBe(copy);
  expect(dailyReportFailureMessage('provider_refused', true)).toBe(copy);
});

test('preserves the refusal even when its workflow diagnostic cannot be reported', async () => {
  let attempts = 0;
  const restore = installNativeModule('OrotProviderDiagnostics', {
    enabled: true,
    report(feature: string, stage: string, outcome: string) {
      if (
        feature === 'daily_report' &&
        stage === 'workflow' &&
        outcome === 'safety_refusal'
      ) {
        attempts++;
        throw new Error('Synthetic failure of the optional refusal sink.');
      }
    },
  });
  try {
    const signal = new AbortController().signal;
    const result = await boundedDailyReport(signal, null, async () => {
      reportDailyWorkflowFailure('provider_refused');
      return { status: 'failed' as const, code: 'provider_refused' as const };
    });
    expect(result).toEqual({ status: 'failed', code: 'provider_refused' });
    expect(attempts).toBe(1);
    const unrelated = await boundedDailyReport(signal, null, async () => {
      throw new Error('Synthetic independent workflow failure.');
    });
    expect(unrelated).toEqual({ status: 'failed', code: 'error' });
    expect(attempts).toBe(1);
  } finally {
    restore();
  }
});
