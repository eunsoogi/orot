import type { JsonObject } from '@orot/model-runtime';
import { now } from '../testSupport/persistenceFixtures';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { createOverviewVisitPeriodEmptyProof } from '../overviewVisitPeriodEmptyProof';
import {
  canonicalVisitRequest,
  complete,
  passiveTools,
  scriptedProvider,
  withProtectedVisit,
} from '../testSupport/overviewCanonicalVisitFixture';
import { runVisitQuestionWorkflow } from '../workflow';

test('one exact local scope confirms all completed SQLite topics, but no insertion ABA, delayed owner or unregistered reader can reuse it', async () => {
  jest.useFakeTimers({ now: new Date(now) });
  const f = await visitHealthFixture('sleep');
  const signal = new AbortController();
  try {
    const proof = createOverviewVisitPeriodEmptyProof(f.read);
    expect(await proof(signal.signal)).toBeUndefined();
    await f.records.delete('health_observation', f.observation.id);
    const stable = await proof(signal.signal);
    expect(await stable?.()).toBe(true);
    await f.records.put('health_observation', f.observation);
    await f.records.delete('health_observation', f.observation.id);
    expect(await stable?.()).toBe(false);

    const live = await proof(signal.signal);
    expect(await live?.()).toBe(true);
    signal.abort();
    expect(await live?.()).toBe(false);
    expect(await proof(signal.signal)).toBeUndefined();

    const unregistered = jest.fn(f.read);
    expect(
      await createOverviewVisitPeriodEmptyProof(unregistered)(
        new AbortController().signal,
      ),
    ).toBeUndefined();
    expect(unregistered).not.toHaveBeenCalled();
  } finally {
    f.close();
    jest.useRealTimers();
  }
});

test.each(['exact empty', 'other tool', 'changed window'] as const)(
  'only an accepted canonical read and live recapture certify an empty Visit: %s',
  async mode =>
    withProtectedVisit(async fixture => {
      await fixture.records.delete(
        'health_observation',
        fixture.observation.id,
      );
      const original = fixture.prepared.captureOverviewEmptyPeriod!;
      const recheck = jest.fn();
      const transport = scriptedProvider(async (_wire, call) => {
        if (call === 0) {
          const canonical = mode !== 'other tool';
          const period: JsonObject = {
            period: { mode: 'relative', days: 30 },
            detail: 'summary',
          };
          const ranked: JsonObject = { query: '합성 수면 기록' };
          return {
            text: '',
            finishReason: 'tool_calls',
            toolCalls: [
              {
                id: 'fixture-local-read',
                name: canonical
                  ? 'local-health-context'
                  : 'visit-question-personal-record-search',
                arguments: canonical ? period : ranked,
              },
            ],
          };
        }
        if (mode === 'changed window')
          await fixture.records.put('health_observation', {
            ...fixture.observation,
            endedAt: '2026-10-01T02:00:00Z',
            value: { kind: 'text', text: '3' },
          });
        return complete({
          type: 'result',
          value: {
            status: 'needs_clarification',
            message: '무엇을 확인할까요?',
          },
          citations: [],
        });
      });
      const confirmConsent = jest.fn(async () => false);
      const result = await runVisitQuestionWorkflow({
        prepared: {
          ...fixture.prepared,
          async captureOverviewEmptyPeriod(signal) {
            const ticket = await original(signal);
            return (
              ticket &&
              (async () => {
                recheck();
                return ticket();
              })
            );
          },
        },
        selection: transport.selection,
        providerOptions: transport.options,
        generatedTools: passiveTools(),
        directOverview: true,
        request: canonicalVisitRequest,
        confirmConsent,
      });
      expect(confirmConsent).not.toHaveBeenCalled();
      if (mode === 'exact empty') {
        expect(result).toMatchObject({
          status: 'no_evidence',
          emptyScope: 'recent_local_health',
        });
      } else {
        expect(result.status).not.toBe('no_evidence');
      }
      expect(recheck).toHaveBeenCalledTimes(mode === 'other tool' ? 0 : 1);
    }),
);

test.each(['prefetch', 'revalidate', 'capture', 'recapture'] as const)(
  'cancels Visit %s before a retired protected read returns',
  async phase =>
    withProtectedVisit(async fixture => {
      const controller = new AbortController();
      const { promise: entered, resolve: enter } =
        Promise.withResolvers<void>();
      const { promise: late, resolve: release } = Promise.withResolvers<void>();
      const pauseAt = async (step: typeof phase) => {
        if (step !== phase) return;
        enter();
        await late;
      };
      const prepared = fixture.prepared;
      const periodTool = prepared.overviewHealthContextTool!;
      if (phase === 'capture' || phase === 'recapture')
        await fixture.records.delete(
          'health_observation',
          fixture.observation.id,
        );
      const transport = scriptedProvider(async (_wire, call) =>
        call === 0
          ? {
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [
                {
                  id: 'fixture-canonical-abort',
                  name: 'local-health-context',
                  arguments: {
                    period: { mode: 'relative', days: 30 },
                    detail: 'summary',
                  },
                },
              ],
            }
          : complete({
              type: 'result',
              value: {
                status: 'needs_clarification',
                message: '무엇을 확인할까요?',
              },
              citations: [],
            }),
      );
      let settled:
        Awaited<ReturnType<typeof runVisitQuestionWorkflow>> | undefined;
      const running = runVisitQuestionWorkflow({
        prepared: {
          ...prepared,
          overviewHealthContextTool: {
            ...periodTool,
            async search(request) {
              const batch = await periodTool.search(request);
              if (request.operationKey === 'overview-visit-health-period')
                await pauseAt('prefetch');
              return batch;
            },
          },
          async revalidateEvidence(references, options) {
            const valid = await prepared.revalidateEvidence(
              references,
              options,
            );
            if (references.length) await pauseAt('revalidate');
            return valid;
          },
          async captureOverviewEmptyPeriod(signal) {
            const proof = await prepared.captureOverviewEmptyPeriod!(signal);
            await pauseAt('capture');
            return (
              proof &&
              (async () => {
                const current = await proof();
                await pauseAt('recapture');
                return current;
              })
            );
          },
        },
        selection: transport.selection,
        providerOptions: transport.options,
        generatedTools: passiveTools(),
        directOverview: true,
        request: canonicalVisitRequest,
        signal: controller.signal,
      }).then(value => {
        settled = value;
      });
      try {
        await entered;
        const calls = phase === 'recapture' ? 2 : 0;
        expect(transport.requests).toHaveLength(calls);
        controller.abort();
        // Only the JS abort boundary may resolve this run while the read is held.
        for (let turn = 0; turn < 100 && !settled; turn += 1)
          await Promise.resolve();
        expect(settled).toEqual({ status: 'cancelled' });
        expect(transport.requests).toHaveLength(calls);
      } finally {
        release();
        await running;
      }
    }),
);
