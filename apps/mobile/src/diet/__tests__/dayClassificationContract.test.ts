import { classifyDay } from '../classifyDayPhotos';
import {
  inlineOutcomeForScan,
  resolveDayBatchOutcome,
} from '../dayClassificationState';
import type { SupportedPhotoInput } from '../mealMenuRecognitionGate';
import type { DayPhoto } from '../mealPhotoNative';

jest.mock('../../aiFeatures/integration/conversationModelPhotoInput', () => ({
  isSendablePhotoJPEG: () => true,
}));
jest.mock('../../aiFeatures/integration/featurePhotoInput', () => ({}));
jest.mock('../mealMenuRecognitionConsent', () => ({
  captureMealMenuConsentValidity: () => () => true,
}));
jest.mock('../dayPhotoLibrary', () => ({}));
jest.mock('../mealPhotoNative', () => ({}));
jest.mock('../mealMenuRecognitionSend', () => ({
  sendUntilAborted: (send: () => unknown) => send(),
}));

const photos = ['a', 'b'].map(assetLocalId => ({
  assetLocalId,
  jpeg: 'synthetic',
})) as DayPhoto[];

async function run(text: string) {
  const send = jest.fn(async () => ({ status: 'text' as const, text }));
  const model: SupportedPhotoInput = {
    status: 'supported',
    providerId: 'test',
    modelId: 'vision',
    providerName: 'Test',
    modelName: 'Vision',
    recipient: 'Test',
    send,
  };
  const outcome = await classifyDay(
    photos,
    model,
    new AbortController().signal,
    () => {},
    async () => model,
    {
      has: async () => true,
      hasDigest: async () => true,
      grant: async () => null,
      earlierQuestionOpen: async () => false,
      closeEarlierQuestion: async () => undefined,
    },
  );
  expect(send).toHaveBeenCalledTimes(1);
  return outcome;
}

test.each(['{"decisions":["other","other"]}', '["other","other"]'])(
  'only an accepted, complete response can present no food (%s)',
  async text => {
    const outcome = await run(text);
    expect([...outcome.results]).toEqual([
      ['a', 'other'],
      ['b', 'other'],
    ]);
    expect(
      resolveDayBatchOutcome({ status: 'done', outcome }, true),
    ).toMatchObject({
      kind: 'inline',
      outcome: { kind: 'noFood' },
    });
  },
);

test('the shared object maps exact input order to a staged review, not a saved meal', async () => {
  const outcome = await run('{"decisions":["other","food"]}');
  expect(
    resolveDayBatchOutcome({ status: 'done', outcome }, true),
  ).toMatchObject({
    kind: 'sheet',
    foodIds: ['b'],
  });
});

test.each([
  '{"decisions":["other"]}',
  '{"decisions":["other","other"],"extra":true}',
  '{"decisions":["other","bad"]}',
  'Summary: {"decisions":["other","other"]}',
])(
  'rejects malformed response without a fake empty verdict or extra send (%s)',
  async text => {
    const outcome = await run(text);
    expect(outcome.reason).toBe('invalidResponse');
    expect(outcome.results.size).toBe(0);
    expect(
      resolveDayBatchOutcome({ status: 'done', outcome }, true),
    ).toMatchObject({
      kind: 'inline',
      outcome: { kind: 'error', reason: 'invalidResponse' },
    });
  },
);

test('distinguishes no photos, all registered, previously scanned and unreadable candidates', () => {
  const scan = {
    access: 'full' as const,
    ids: ['a'],
    fresh: [],
    registered: 1,
    skipped: 0,
    failed: 0,
  };
  expect(inlineOutcomeForScan({ ...scan, ids: [] }, true)?.kind).toBe('empty');
  expect(inlineOutcomeForScan(scan, true)?.kind).toBe('allRegistered');
  expect(
    inlineOutcomeForScan({ ...scan, registered: 0, skipped: 1 }, true)?.kind,
  ).toBe('noFresh');
  expect(inlineOutcomeForScan({ ...scan, failed: 1 }, true)).toMatchObject({
    kind: 'error',
    reason: 'scanError',
  });
  expect(
    resolveDayBatchOutcome(
      { status: 'emptyAfterFilter', skipped: 1, failed: 0 },
      true,
    ),
  ).toMatchObject({ outcome: { kind: 'noFresh' } });
  expect(
    resolveDayBatchOutcome(
      { status: 'emptyAfterFilter', skipped: 0, failed: 0 },
      true,
    ),
  ).toMatchObject({ outcome: { kind: 'allRegistered' } });
});
