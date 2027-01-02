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

async function run(text: string, sent = photos) {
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
    sent,
    model,
    new AbortController().signal,
    () => {},
    async () => model,
    {
      has: async () => true,
      state: async () => 'granted',
      recorded: async () => true,
      digestState: async () => 'granted',
      grant: async () => null,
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
      resolveDayBatchOutcome(
        {
          status: 'done',
          outcome,
          unchecked: photos.length - outcome.results.size,
        },
        true,
      ),
    ).toMatchObject({
      kind: 'inline',
      outcome: { kind: 'noFood' },
    });
  },
);

test('the shared object maps exact input order to a staged review, not a saved meal', async () => {
  const outcome = await run('{"decisions":["other","food"]}');
  expect(
    resolveDayBatchOutcome(
      {
        status: 'done',
        outcome,
        unchecked: photos.length - outcome.results.size,
      },
      true,
    ),
  ).toMatchObject({
    kind: 'sheet',
    foodIds: ['b'],
  });
});

const answer = '{"decisions":["other","food"]}';

test.each([
  ['a description before it', `사진에는 책상과 찌개가 보입니다.\n\n${answer}`],
  ['a description after it', `${answer}\n두 번째 사진은 조금 흐립니다.`],
  [
    'a described code fence',
    `결과입니다.\n\`\`\`json\n${answer}\n\`\`\`\n이상입니다.`,
  ],
  ['a fence on one line', `\`\`\`json ${answer} \`\`\``],
  ['a long description', `${'사진 설명입니다. '.repeat(80)}\n${answer}`],
  ['a space before the fence language', `\`\`\` json\n${answer}\n\`\`\``],
  ['numbered keys', '{"photo-1":"other","photo-2":"food"}'],
  [
    'numbered entries out of order',
    '[{"photo":2,"decision":"food"},{"photo":1,"decision":"other"}]',
  ],
  ['letter case and spaces', '{"decisions":["Other"," FOOD "]}'],
])('reads the one complete answer with %s', async (_, text) => {
  const outcome = await run(text);
  expect(outcome.reason).toBe('complete');
  expect([...outcome.results]).toEqual([
    ['a', 'other'],
    ['b', 'food'],
  ]);
});

test.each([
  '"food"',
  '{"decision":"food"}',
  '{"decisions":"food"}',
  '{"photo-1":"food"}',
])('one value answers a batch of one photo (%s)', async text => {
  const outcome = await run(text, photos.slice(0, 1));
  expect([...outcome.results]).toEqual([['a', 'food']]);
});

test.each([
  '{"photo-1":"food","photo-1":"other"}',
  '{"photo-2":"food"}',
  '["food","food"]',
])('one photo gets no judgment from an unclear answer (%s)', async text => {
  const outcome = await run(text, photos.slice(0, 1));
  expect(outcome.reason).toBe('invalidResponse');
  expect(outcome.results.size).toBe(0);
});

test.each([
  '{"decisions":["other"]}',
  '{"decisions":["other","food","food"]}',
  '{"decisions":["other","foo',
  `\`\`\`json\n${answer}`,
  `${answer}\n${answer}`,
  '{"decisions":["food","food"],"decisions":["other","other"]}',
  `${answer}\n{"decisions":["food","food"]}`,
  `첫 번째 사진은 food입니다.\n${answer}`,
  `["food"]\n\`\`\`json\n${answer}\n\`\`\``,
  '사진에는 음식이 보입니다.',
  '{"decisions":["음식 아님","음식"]}',
  '"food"',
  '{"decision":"food"}',
  '{"photo-0":"food","photo-1":"other"}',
  '{"photo-1":"food","photo-3":"other"}',
  '{"photo-1":"food"}',
  '{"photo-1":"food","photo-1":"other","photo-2":"food"}',
  '[{"photo":1,"decision":"food"},{"photo":1,"decision":"other"}]',
  '[{"photo":1,"decision":"food"},"other"]',
  '[{"photo":1,"decision":"food","sure":false},{"photo":2,"decision":"food"}]',
  `${'가'.repeat(4096)}\n${answer}`,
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
      resolveDayBatchOutcome(
        {
          status: 'done',
          outcome,
          unchecked: photos.length - outcome.results.size,
        },
        true,
      ),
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
