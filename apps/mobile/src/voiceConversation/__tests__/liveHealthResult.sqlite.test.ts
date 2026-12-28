import {
  mockHealthConsent,
  openHealthVoiceCall,
} from '../testSupport/openHealthVoiceCall';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import { putMedicationRecords } from '../../aiFeatures/integration/testSupport/medicationRecords';
import { healthContextSizeGaps } from '../../conversationTools/healthContextSizeGaps';
import { readCoverageMaterial } from '../../healthEvidence/healthContext/testSupport/coverageMaterial';
import { coverageNow } from '../../healthEvidence/healthContext/testSupport/coverageRecords';
import { HEALTH_CONTEXT_TOPICS } from '../../healthEvidence/healthContext/types';
import { liveResultLimit } from '../stockLiveToolCatalog';

type Options = Parameters<typeof openHealthVoiceCall>[0];
let call: Awaited<ReturnType<typeof openHealthVoiceCall>> | undefined;
const open = async (options: Options) =>
  (call = await openHealthVoiceCall(options));
afterEach(() => {
  mockHealthConsent.allowed = true;
  call?.close();
  call = undefined;
});

const all = { topics: HEALTH_CONTEXT_TOPICS };
/** Made-up kinds of measurement and three medications beside the other records. */
const manyKinds = (count: number) => async (database: SqlDatabase) => {
  const records = createRecordRepository(database);
  await putMedicationRecords(records);
  await records.transaction(async writer => {
    for (let kind = 0; kind < count; kind += 1)
      for (let day = 1; day <= 12; day += 1)
        await writer.put('health_observation', {
          ...healthObservation(
            `kind-${kind}-${day}`,
            `synthetic_kind_${String(kind).padStart(2, '0')}`,
            new Date(Date.parse(coverageNow) - day * 86_400_000).toISOString(),
          ),
          ingestedAt: coverageNow,
        });
  });
};
const body = (content: string) =>
  JSON.parse(content.slice('health_context: '.length));
/** The same period as a text Conversation gives it to a model. */
const inConversation = async (seed: Options['seed']) => {
  const { batch } = await readCoverageMaterial('dense', { seed });
  return batch.items.map(item => item.content);
};

test.each([
  ['an ordinary period with medications', 0, 'summary'],
  ['the same period by week', 0, 'weekly'],
  ['many kinds of measurement', 20, 'summary'],
] as const)(
  'a voice call hears %s whole above the former limit of 8,192 bytes',
  async (_name, kinds, detail) => {
    const seed = manyKinds(kinds);
    const { receive } = await open({ size: 'dense', seed });
    const bytes = await receive({ ...all, detail });
    expect(utf8ByteLength(bytes)).toBeGreaterThan(8192);
    const heard = JSON.parse(bytes);
    expect(heard).toMatchObject({ complete: true, gaps: [] });
    if (detail === 'summary')
      expect(heard.items.map((item: { content: string }) => item.content)) //
        .toEqual(await inConversation(seed));
    else expect(heard.items).toHaveLength(HEALTH_CONTEXT_TOPICS.length);
  },
);

test('a voice call hears the topics that fit, and the others in the same question', async () => {
  const seed = manyKinds(26);
  const conversation = await inConversation(seed);
  const { ask } = await open({ size: 'dense', seed });
  const first = await ask(all);
  expect(first).toMatchObject({
    complete: false,
    gaps: [healthContextSizeGaps.topics],
  });
  const heard = first.items.map(item => item.content);
  expect(heard.length).toBeGreaterThan(2);
  // Whole topics only, each as Conversation has it.
  expect(conversation).toEqual(expect.arrayContaining(heard));
  const named = heard.map(content => body(content).topic);
  const missing = HEALTH_CONTEXT_TOPICS.filter(topic => !named.includes(topic));
  expect(missing).not.toEqual([]);
  const next = await ask({ topics: [missing[0]] }, 'turn-1');
  expect(next).toMatchObject({ complete: true, gaps: [] });
  expect(conversation).toContain(next.items[0]!.content);
});

test('a topic over the limit keeps whole kinds and names the ones left out', async () => {
  const seed = manyKinds(45);
  const [, whole] = await inConversation(seed);
  expect(utf8ByteLength(whole!)).toBeGreaterThan(liveResultLimit);
  const { receive } = await open({ size: 'dense', seed });
  const bytes = await receive({ topics: ['measurements'] });
  expect(utf8ByteLength(bytes)).toBeLessThanOrEqual(liveResultLimit);
  const heard = JSON.parse(bytes);
  expect(heard).toMatchObject({
    complete: false,
    gaps: [healthContextSizeGaps.withinTopic],
  });
  const { leftOut, quantities, ...rest } = body(heard.items[0].content);
  const { quantities: every, ...others } = body(whole!);
  expect(rest).toEqual(others);
  expect(quantities.length).toBeGreaterThan(20);
  expect(quantities).toEqual(every.slice(0, quantities.length));
  expect(leftOut).toEqual(
    every
      .slice(quantities.length)
      .map(({ concept }: { concept: string }) => concept),
  );
});

test('a voice call hears that nothing is recorded', async () => {
  const { ask } = await open({});
  expect(await ask(all)).toEqual({
    tool: 'local-health-context',
    items: [],
    complete: true,
    gaps: [],
  });
});

test('a voice call hears that a read failed, and the next read works', async () => {
  const { ask, storage } = await open({ size: 'short' });
  storage.read.mockRejectedValueOnce(new Error('synthetic read failure'));
  expect(await ask({ topics: ['sleep'] })).toEqual({
    tool: 'local-health-context',
    items: [],
    complete: false,
    gaps: [],
    unavailable: true,
  });
  expect(await ask({ topics: ['sleep'] })).toMatchObject({ complete: true });
});

test.each([
  [
    'a category without records',
    'resting_heart_rate',
    '2026-12-10T00:00:00Z',
    'typed_heart_rate_proof_unavailable',
  ],
  [
    'workout heart rate',
    'workout_heart_rate',
    '2026-12-10T00:00:00Z',
    'workout_heart_rate_exact_association_unavailable',
  ],
  [
    'more than 31 days',
    'ordinary_average',
    '2026-10-10T00:00:00Z',
    'typed_heart_rate_scope_too_large_request_narrower_period',
  ],
])(
  'a voice call hears why a heart-rate read has nothing: %s',
  async (_name, heartRate, fromInclusive, gap) => {
    const { ask } = await open({ size: 'short' });
    const window = {
      fromInclusive,
      toExclusive: coverageNow,
      timeZone: 'Asia/Seoul',
      heartRate,
    };
    expect(await ask({ window })).toEqual({
      tool: 'local-health-context',
      items: [],
      complete: false,
      gaps: [gap],
    });
  },
);

test('every voice model gets the same result', async () => {
  const seed = manyKinds(26);
  const results: string[] = [];
  for (const backendModel of ['gpt-6-luna', 'gpt-6-sol']) {
    const { ask, close } = await openHealthVoiceCall({
      size: 'dense',
      seed,
      backendModel,
    });
    const { items, ...rest } = await ask(all);
    results.push(
      JSON.stringify({ ...rest, items: items.map(item => item.content) }),
    );
    close();
  }
  expect(results[0]).toBe(results[1]);
});

test('a read the person did not allow sends nothing', async () => {
  const { ask, request, settle, storage } = await open({ size: 'short' });
  mockHealthConsent.allowed = false;
  const { reviewed } = mockHealthConsent;
  await request(all);
  expect(mockHealthConsent.reviewed).toBe(reviewed + 1);
  expect(storage.read).not.toHaveBeenCalled();
  mockHealthConsent.allowed = true;
  // The later answer is the first one that native gets.
  expect(await ask({ topics: ['sleep'] })).toMatchObject({ complete: true });
  expect(settle).toHaveBeenCalledTimes(1);
});
