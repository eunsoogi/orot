import '../../../test-support/mocks/memoryDatabase';
import {
  classifyDay,
  DAY_CLASSIFICATION_CONCURRENCY,
} from '../classifyDayPhotos';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
} from '../mealMenuRecognitionConsent';
import type { DayPhoto } from '../mealPhotoNative';
import { CALENDAR_DECISIONS_PROVIDER_ID } from '../../providers/calendarDecisions/calendarDecisionsIdentity';
import { deferred } from '../testSupport/dayClassificationSupport';
import { hashOf } from '../testSupport/dietTestSupport';
import {
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
  lookupNow,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';

const makePhotos = (count: number): DayPhoto[] =>
  Array.from({ length: count }, (_, i) => ({
    assetLocalId: `asset-${i}`,
    contentHash: hashOf(`asset-${i}`),
    assetAt: lookupNow,
    jpeg: cleanJpeg(i % 250),
  }));

const tick = () => new Promise(resolve => setTimeout(resolve, 10));

test('classifyDay runs batches with bounded concurrency, deterministic order, and monotonic progress', async () => {
  const f = await lookupFixture();
  try {
    const consent = createMealMenuRecognitionConsent({
      receipts: f.receipts,
      digest: sha256,
      scope: dayPhotoScope,
    });
    const gates: Array<
      ReturnType<typeof deferred<{ status: 'text'; text: string }>>
    > = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const { input, send } = fakePhotoInput(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const gate = deferred<{ status: 'text'; text: string }>();
      gates.push(gate);
      try {
        return await gate.promise;
      } finally {
        inFlight--;
      }
    });
    await consent.grant(input);
    const photos = makePhotos(18);
    const progressValues: number[] = [];
    const run = classifyDay(
      photos,
      input,
      new AbortController().signal,
      n => progressValues.push(n),
      async () => input,
      consent,
    );
    await tick();
    expect(maxInFlight).toBe(DAY_CLASSIFICATION_CONCURRENCY);
    expect(gates).toHaveLength(DAY_CLASSIFICATION_CONCURRENCY);

    gates[3]!.resolve({ status: 'text', text: '["other","food","other"]' });
    gates[1]!.resolve({ status: 'text', text: '["food","other","food"]' });
    gates[0]!.resolve({ status: 'text', text: '["food","food","other"]' });
    gates[2]!.resolve({ status: 'text', text: '["unsure","other","food"]' });
    await tick();
    expect(gates).toHaveLength(6);
    gates[5]!.resolve({ status: 'text', text: '["food","other","other"]' });
    gates[4]!.resolve({ status: 'text', text: '["other","food","food"]' });

    const outcome = await run;
    expect(outcome.reason).toBe('complete');
    expect(send).toHaveBeenCalledTimes(6);
    expect(progressValues).toEqual([3, 6, 9, 12, 15, 18]);
    expect([...outcome.results.keys()]).toEqual(
      photos.map(p => p.assetLocalId),
    );
    expect([
      outcome.results.get('asset-0'),
      outcome.results.get('asset-9'),
      outcome.results.get('asset-10'),
    ]).toEqual(['food', 'other', 'food']);
  } finally {
    f.close();
  }
});

test('classifyDay stops remaining batches on partial failure and mid-run library access change', async () => {
  const f = await lookupFixture();
  try {
    const consent = createMealMenuRecognitionConsent({
      receipts: f.receipts,
      digest: sha256,
      scope: dayPhotoScope,
    });
    type Reply =
      | { status: 'text'; text: string }
      | { status: 'failed'; reason: 'offline' };
    const gates: Array<ReturnType<typeof deferred<Reply>>> = [];
    const { input } = fakePhotoInput(async () => {
      const gate = deferred<Reply>();
      gates.push(gate);
      return gate.promise;
    });
    await consent.grant(input);
    const photos = makePhotos(15);
    const failureRun = classifyDay(
      photos,
      input,
      new AbortController().signal,
      jest.fn(),
      async () => input,
      consent,
    );
    await tick();
    gates[0]!.resolve({ status: 'text', text: '["food","other","food"]' });
    await tick();
    gates[1]!.resolve({ status: 'failed', reason: 'offline' });
    const failureOutcome = await failureRun;
    expect(failureOutcome.reason).toBe('offline');
    expect([...failureOutcome.results.keys()]).toEqual([
      'asset-0',
      'asset-1',
      'asset-2',
    ]);

    let allowedCalls = 0;
    const { input: accessInput, send: accessSend } = fakePhotoInput(() => ({
      status: 'text',
      text: '["food","other","food"]',
    }));
    await consent.grant(accessInput);
    const accessOutcome = await classifyDay(
      photos,
      accessInput,
      new AbortController().signal,
      jest.fn(),
      async () => accessInput,
      consent,
      async () => ++allowedCalls <= 4,
    );
    expect(accessOutcome.reason).toBe('accessChanged');
    expect(accessSend).toHaveBeenCalledTimes(4);
  } finally {
    f.close();
  }
});

test.each([
  [4, 3],
  [2, 2],
])(
  'keeps a Calendar slot when Diet Decisions requests %i workers',
  async (requested, admitted) => {
    const f = await lookupFixture();
    const gate = deferred<{ status: 'text'; text: string }>();
    const result = { status: 'text', text: '["food","other","food"]' } as const;
    try {
      const consent = createMealMenuRecognitionConsent({
        receipts: f.receipts,
        digest: sha256,
        scope: dayPhotoScope,
        credentialEpoch: async () => 'a'.repeat(64),
      });
      const { input, send } = fakePhotoInput(() => gate.promise, {
        providerId: CALENDAR_DECISIONS_PROVIDER_ID,
      });
      await consent.grant(input);
      const run = classifyDay(
        makePhotos(12),
        input,
        new AbortController().signal,
        jest.fn(),
        async () => input,
        consent,
        undefined,
        requested,
      );
      try {
        await tick();
        expect(send).toHaveBeenCalledTimes(admitted);
      } finally {
        gate.resolve(result);
        expect(await run).toMatchObject({ reason: 'complete' });
      }
      expect(send).toHaveBeenCalledTimes(4);
    } finally {
      f.close();
    }
  },
);
