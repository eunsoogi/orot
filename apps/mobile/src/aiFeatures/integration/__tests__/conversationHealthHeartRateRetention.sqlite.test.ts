import '../../../../test-support/mocks/unlockedDevice';
import { sourcesOpen } from '../testSupport/sourcesOpen';
import { formatDateTime } from '../../../i18n';
import { heartRateTransport } from '../testSupport/heartRateTransport';
import {
  answer,
  reopenHeartRateAnswer,
  healthWindow,
  record,
  scope,
} from '../testSupport/heartRateRetentionFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
  ),
);
test.each(['earlier', 'current'] as const)(
  'a saved %s heart-rate answer keeps its answer and opens its source',
  async mode => {
    const { f } = await reopenHeartRateAnswer(mode);
    try {
      await f.repository.delete('health_observation', record.id);
      await expect(f.storage.read('typed-answer')).resolves.toBeNull();
    } finally {
      f.close();
    }
  },
);

test.each([
  'revoked',
  'revoked-before-dispatch',
  'corrected',
  'deleted',
  'different-period',
  'over-limit',
  'replayed-period',
  'missing-membership',
] as const)(
  'a reopened typed answer cannot authorize another heart-rate request (%s)',
  async scenario => {
    const { f, data, saved, restored, reference } =
      await reopenHeartRateAnswer('earlier');
    try {
      const signal = new AbortController().signal;
      const fresh = data.readHealthContext!;
      const prior = await fresh(
        {
          fromInclusive: scope.fromInclusive,
          toExclusive: scope.toExclusive,
          timeZone: 'UTC',
          typedHeartRateCategory: 'resting_heart_rate',
        },
        ['measurements'],
        signal,
      );
      const next =
        scenario === 'different-period' || scenario === 'replayed-period';
      const window = next
        ? {
            ...healthWindow,
            fromInclusive: scope.toExclusive,
            toExclusive: '2026-10-04T00:00:00Z',
          }
        : scenario === 'over-limit'
          ? {
              ...healthWindow,
              toExclusive: '2026-11-02T00:00:00Z',
            }
          : healthWindow;
      if (scenario === 'corrected' || scenario === 'different-period') {
        await f.repository.put('health_observation', {
          ...record,
          ...(next
            ? {
                id: 'healthkit:restingHeartRate:new-sample',
                effectiveAt: window.fromInclusive,
                recordedAt: window.fromInclusive,
                ingestedAt: window.fromInclusive,
                provenance: {
                  ...record.provenance,
                  sourceRecordIds: ['new-sample'],
                },
              }
            : {}),
          value: { kind: 'quantity', amount: 81, unit: 'count/min' },
        });
      }
      if (scenario === 'deleted')
        await f.repository.delete('health_observation', record.id);
      if (scenario === 'corrected' || scenario === 'deleted')
        await expect(sourcesOpen(restored, [reference], signal)).resolves.toBe(
          false,
        );
      const read = jest.fn<ReturnType<typeof fresh>, Parameters<typeof fresh>>(
        async (...args) => {
          if (
            args[0].fromInclusive === window.fromInclusive &&
            scenario === 'replayed-period'
          )
            return prior;
          if (scenario === 'missing-membership')
            return {
              ...prior,
              typedHeartRate: {
                ...prior.typedHeartRate!,
                membershipRevision: '',
              },
            };
          return fresh(...args);
        },
      );
      data.readHealthContext = read;
      const current = publicEvidenceFixture();
      current.authorize.mockImplementation(async request =>
        scenario === 'revoked' ||
        (scenario === 'revoked-before-dispatch' &&
          JSON.stringify(request).includes('meanBpm'))
          ? 'renewal_required'
          : 'authorized',
      );
      const { send, generate, external } = heartRateTransport(
        data,
        current,
        window,
      );
      const session = {
        id: 'session',
        version: (await f.storage.activeSessionVersion('session'))!,
      };
      await send(
        '이 기간의 휴식기 심박수를 다시 확인해 주세요.',
        [{ role: 'user', content: saved.question }],
        signal,
        {
          inputOrigin: 'composer',
          suppressContextualOpening: true,
          retentionSession: session,
          retainedHistory: [{ id: saved.id, question: saved.question }],
        },
      );
      expect(current.authorize).toHaveBeenCalled();
      const calls = generate.mock.calls.map(([request]) =>
        JSON.stringify(request.messages),
      );
      expect(calls.join()).not.toContain(answer);
      expect(calls.join()).not.toContain('private-source');
      expect(calls.join()).not.toContain('new-sample');
      expect(external).not.toHaveBeenCalled();
      const reads = read.mock.calls.filter(([w]) => w.typedHeartRateCategory);
      const payloads = calls
        .filter(call => call.includes('meanBpm'))
        .map(call => {
          const fact = call
            .replaceAll('\\', '')
            .match(/typed_heart_rate: (\{[^}]+\})/u);
          if (!fact) throw new Error('Missing typed heart-rate evidence.');
          return JSON.parse(fact[1]!);
        });
      if (scenario === 'revoked' || scenario === 'over-limit') {
        expect(reads).toHaveLength(0);
        if (scenario === 'revoked') expect(generate).not.toHaveBeenCalled();
        else expect(calls.join()).toContain('typed_heart_rate_scope_too_large');
      } else {
        expect(reads.map(([w]) => w)).toContainEqual({
          fromInclusive: window.fromInclusive,
          toExclusive: window.toExclusive,
          timeZone: 'UTC',
          typedHeartRateCategory: window.heartRate,
        });
      }
      if (scenario === 'corrected' || scenario === 'different-period') {
        expect(payloads).toEqual([
          {
            category: '휴식기 심박수',
            period: [window.fromInclusive, window.toExclusive]
              .map(at => formatDateTime(new Date(at)))
              .join(' ~ '),
            meanBpm: 81,
            sampleCount: 1,
            unit: '회/분',
          },
        ]);
      } else {
        expect(payloads).toHaveLength(0);
        if (scenario === 'revoked-before-dispatch')
          expect(JSON.stringify(current.authorize.mock.calls)).toContain(
            'meanBpm',
          );
        else if (scenario !== 'revoked' && scenario !== 'over-limit')
          expect(calls.join()).toContain('typed_heart_rate_proof_unavailable');
      }
    } finally {
      f.close();
    }
  },
);
