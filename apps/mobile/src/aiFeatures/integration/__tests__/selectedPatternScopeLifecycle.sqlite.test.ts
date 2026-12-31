import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import { seedSelectedPatternObservations } from '../testSupport/selectedHealthPatternTurnFixture';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import { createSelectedPatternQuantityReader } from '../selectedPatternQuantityReader';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { syntheticHealthPatternTools } from '../testSupport/healthPatternToolsFixture';
import {
  InMemoryFakeLanguageModelProvider,
  providerSuccess,
} from '@orot/model-runtime';
import type { Selection, PatternResult } from '../selectedHealthPatternTypes';

const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-15T00:00:00Z',
  timeZone: 'UTC',
};
const plan = healthPatternPlanFor(
  'body-mass',
  'systolic-pressure',
  'same_civil_day',
  'lower_vs_upper_observed',
)!;
const ready = (
  result: Awaited<
    ReturnType<ReturnType<typeof createSelectedHealthPatternService>['launch']>
  >,
): result is PatternResult =>
  result.status === 'ready' || result.status === 'no-meaningful-difference';

async function open() {
  const f = await canonicalFixture();
  const repository = await seedSelectedPatternObservations(f.database, 14);
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false },
  });
  const generate = jest.spyOn(provider, 'generate').mockResolvedValue(
    providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: { presentation: 'difference-first' },
      }),
      finishReason: 'complete',
      toolCalls: [],
    }),
  );
  const model = { providerId: provider.id, modelId: 'synthetic' };
  const service = createSelectedHealthPatternService({
    selectedAi: async () => ({
      status: 'ready',
      ...model,
      provider,
      recipient: 'device',
      remoteProcessing: false,
      selection: model,
      option: {
        provider,
        modelId: model.modelId,
        displayName: 'Synthetic',
        privacyBoundary: 'on-device',
        availability: { status: 'available' },
      },
    }),
    consent: {
      authorize: async () => 'authorized',
      isAuthorizationCurrent: () => true,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    tools: syntheticHealthPatternTools(),
  });
  const current = () => true;
  const reader = createSelectedPatternQuantityReader(f.database, {
    isCurrent: current,
    protectedDataAvailable: async () => true,
  });
  const launch = (input: Parameters<typeof service.launch>[1]) => {
    const question = { plan, question: 'Synthetic lifecycle comparison' };
    expect(
      service.prepare({
        question,
        window,
        isCurrent: current,
        readSelectedSeries: reader,
      }),
    ).toBe(true);
    return service.launch(question, input);
  };
  const outside = async () => {
    const row = (await repository.get('health_observation', 'weight-1'))!;
    await repository.put('health_observation', {
      ...row,
      id: 'external-to-window',
      effectiveAt: '2034-12-01T12:00:00Z',
      recordedAt: '2034-12-01T12:00:00Z',
      ingestedAt: '2034-12-01T12:00:00Z',
    });
  };
  const noWitnesses = async () =>
    expect(
      (
        await f.database.execute(
          "SELECT name FROM sqlite_temp_master WHERE name GLOB 'orot_scope_*'",
        )
      ).rows,
    ).toEqual([]);
  return {
    ...f,
    repository,
    service,
    generate,
    launch,
    current,
    outside,
    noWitnesses,
  };
}
const input = (): Selection => ({
  signal: new AbortController().signal,
  isCurrent: () => true,
});

test('a true scope edit after positive model reproof but before live publish refuses actual retention', async () => {
  const f = await open();
  try {
    const retained = jest.fn();
    let published = false;
    const result = await f.launch({
      ...input(),
      async publish(publishedResult, authority) {
        published = true;
        const row = (await f.repository.get('health_observation', 'weight-1'))!;
        await f.repository.put('health_observation', {
          ...row,
          value: { kind: 'quantity', unit: 'kg', amount: 85 },
        });
        const saved = await f.service.retain(publishedResult, {
          signal: authority.signal,
          isCurrent: () => authority.isCurrent(),
          answer: 'Synthetic',
          requestText: 'Synthetic',
          onRetentionCandidate: retained,
        });
        expect(saved).toBe('changed');
        return 'stale_evidence';
      },
    });
    expect(published).toBe(true);
    expect(result.status).toBe('failed');
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(retained).not.toHaveBeenCalled();
    await f.noWitnesses();
  } finally {
    f.close();
  }
});

test('a late retain after real scope cleanup cannot adopt a newer mutation epoch', async () => {
  const f = await open();
  try {
    const result = await f.launch(input());
    expect(ready(result)).toBe(true);
    if (!ready(result)) throw Error('Missing comparison.');
    await f.noWitnesses();
    await f.outside();
    const retained = jest.fn();
    expect(
      await f.service.retain(result, {
        ...input(),
        answer: 'Synthetic',
        requestText: 'Synthetic',
        onRetentionCandidate: retained,
      }),
    ).toBe('changed');
    expect(retained).not.toHaveBeenCalled();
    expect(f.generate).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('route cancellation during authoritative repeat retires actual scope before registration', async () => {
  const f = await open();
  try {
    const controller = new AbortController();
    let repeated = 0;
    f.hooks.afterStatement = sql => {
      if (
        sql.includes('FROM observations o JOIN health_observations') &&
        ++repeated === 2
      )
        controller.abort();
    };
    const result = await f.launch({
      signal: controller.signal,
      isCurrent: () => true,
    });
    f.hooks.afterStatement = undefined;
    expect(repeated).toBe(2);
    expect(result.status).toBe('cancelled');
    expect(f.generate).not.toHaveBeenCalled();
    await f.noWitnesses();
  } finally {
    f.close();
  }
});

test('a new real launch during prior scope release obtains its own witness and neither leaks', async () => {
  const f = await open();
  try {
    let second: ReturnType<typeof f.launch> | undefined;
    f.hooks.beforeStatement = sql => {
      if (
        !second &&
        sql.includes('DROP TRIGGER IF EXISTS temp.orot_scope_watch_')
      ) {
        // Start at the actual native TEMP cleanup boundary; don't await the
        // next transaction from the currently owned callback.
        second = Promise.resolve().then(() => f.launch(input()));
      }
    };
    const first = await f.launch(input());
    expect(ready(first)).toBe(true);
    expect(second).toBeDefined();
    if (!second) throw Error('No actual cleanup overlap.');
    const next = await second;
    expect(ready(next)).toBe(true);
    expect(f.generate).toHaveBeenCalledTimes(2);
    await f.noWitnesses();
  } finally {
    f.close();
  }
});
