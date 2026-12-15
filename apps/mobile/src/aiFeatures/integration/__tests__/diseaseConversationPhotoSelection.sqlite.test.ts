import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import type { DiseaseHypothesisRunOutcome } from '../../../diseaseHypotheses/types';
import { conversationPhotoExclusion } from '../../../healthEvidence/analysisExclusions';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
  period,
  photoId,
  secondJPEG,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { diseaseRunnerWithConversation } from '../diseaseConversationEvidence';

type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
type Workflow = Parameters<
  Parameters<typeof diseaseRunnerWithConversation>[0]
>[0];
const day = 86_400_000;
const end = Date.parse(period.toExclusive);
/** The first instant of the reviewed 90 days that end when the run starts. */
const start = end - 90 * day;
const at = (ms: number) => new Date(ms).toISOString();
const localDate = (ms: number) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }).format(new Date(ms));
const modelLines = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
const result = (missingData: readonly string[]) =>
  ({
    status: 'workflow',
    result: {
      status: 'result',
      value: { hypotheses: [{ missingData }] },
      citations: [],
      coverage: [],
      checkpoint: {},
    },
  }) as unknown as DiseaseHypothesisRunOutcome;
const sentImages = (f: Fixture) =>
  f.photo.startPhotoResponse.mock.calls.map(([, , { directPhoto }]) =>
    'jpegBase64s' in directPhoto
      ? directPhoto.jpegBase64s.map(decoded)
      : 'jpegBase64' in directPhoto
        ? [decoded(directPhoto.jpegBase64)]
        : [],
  );
const missingData = (outcome: DiseaseHypothesisRunOutcome) =>
  outcome.status === 'workflow' && outcome.result.status === 'result'
    ? outcome.result.value.hypotheses[0]!.missingData
    : undefined;

/** Run a new possibility over a synthetic runner that returns `lines`. */
async function possibility(f: Fixture, lines: readonly string[] = ['기존']) {
  const runner = jest.fn(async (_workflow: Workflow) => result(lines));
  const outcome = await diseaseRunnerWithConversation(
    runner as never,
    f.selected,
    f.photo.controller.signal,
    () => period.toExclusive,
  )({ request: '질환 가능성' } as unknown as Workflow, undefined);
  const context = runner.mock.calls[0]![0].context as
    { conversationPhotoContext?: string[] } | undefined;
  return { outcome, photos: context?.conversationPhotoContext ?? [] };
}

/** Five single-photo attachments, oldest first, alternating the two JPEGs. */
async function fiveAttachments(f: Fixture) {
  const days = [1, 10, 20, 30, 40];
  for (const [i, offset] of days.entries())
    await f.add(
      String(i + 1),
      [i % 2 ? secondJPEG : firstJPEG],
      1,
      at(start + offset * day),
    );
  return localDate(start + day);
}

test('more than four images: the newest four go out in attachment order and the oldest is a budget omission', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    const oldest = await fiveAttachments(f);
    const { outcome, photos } = await possibility(f);
    // Files are read newest first while choosing; the oldest is never read.
    expect(f.read.mock.calls.map(([id]) => id)).toEqual(
      ['5', '4', '3', '2'].map(photoId),
    );
    expect(sentImages(f)).toEqual(
      [secondJPEG, firstJPEG, secondJPEG, firstJPEG].map(jpeg => [
        decoded(jpeg),
      ]),
    );
    expect(photos).toHaveLength(4);
    expect(photos[0]).toContain('팔의 푸른 자국');
    expect(missingData(outcome)).toEqual([
      '기존',
      expect.stringMatching(
        new RegExp(`^사진 1장\\(첨부 날짜 ${oldest}\\).*분량을 초과함`),
      ),
    ]);
  } finally {
    f.close();
  }
});

test('an image at the start instant is used and one at the end instant is not', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG], 1, at(start));
    await f.add('2', [secondJPEG], 1, at(end));
    const { photos } = await possibility(f);
    expect(f.read.mock.calls.map(([id]) => id)).toEqual([photoId('1')]);
    expect(sentImages(f)).toEqual([[decoded(firstJPEG)]]);
    expect(photos).toHaveLength(1);
  } finally {
    f.close();
  }
});

test('unrelated images still count: four sent, two unrelated, no fifth image', async () => {
  const f = await openPhotoAnalysis({
    reply: images =>
      JSON.stringify(
        images.map(image =>
          image === secondJPEG ? false : '손등의 붉은 부위',
        ),
      ),
  });
  try {
    await f.approve();
    await fiveAttachments(f);
    const { photos } = await possibility(f);
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(4);
    expect(photos).toHaveLength(2);
  } finally {
    f.close();
  }
});

test.each([
  [['2026-11-02', '2026-11-01'], '2026-11-01, 2026-11-02'],
  [
    ['2026-11-05', '2026-11-01', '2026-11-03', '2026-11-02', '2026-11-04'],
    '2026-11-01~2026-11-05',
  ],
])(
  'the omission line lists up to three dates, else a range (%j)',
  async (dates, shown) => {
    const line = await conversationPhotoExclusion(
      { kind: 'possibilities', mode: 'new' },
      () => ({
        count: dates.length,
        unit: 'photos',
        attachmentDates: dates,
      }),
      ['budget'],
    );
    expect(line).toContain(`(첨부 날짜 ${shown})`);
  },
);

test('six model lines, a meal and one omitted photo: both app lines are shown', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    const meal = [photo('lunch-1', 0, hash('a'))];
    await insertMeal(
      f.archive,
      { ...mealWith('lunch-1', meal), menuItems: [food()] },
      meal,
    );
    await f.add('1', undefined, 1, at(start + day));
    const { outcome } = await possibility(f, modelLines);
    expect(missingData(outcome)).toEqual([
      'm1',
      'm2',
      'm3',
      'm4',
      expect.stringMatching(/^사진 1장/),
      '식단 기록 1건은 질환 가능성 검토에 사용하지 않았어요.',
    ]);
  } finally {
    f.close();
  }
});

test.each([
  ['daily_report', [firstJPEG, secondJPEG]],
  ['visit_questions', [secondJPEG, firstJPEG]],
  ['possibilities', [secondJPEG, firstJPEG]],
] as const)(
  'the shared step keeps Daily Summary in attachment order and uses the newest otherwise (%s)',
  async (kind, sent) => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      const first = Date.parse(period.fromInclusive);
      for (const [i, jpeg] of [firstJPEG, secondJPEG, firstJPEG].entries())
        await f.add(String(i + 1), [jpeg], 1, at(first + (i + 1) * 3_600_000));
      await f.run({
        target: { kind, mode: 'new' },
        budget: { images: 2, characters: 400 },
      });
      expect(sentImages(f)).toEqual(sent.map(jpeg => [decoded(jpeg)]));
    } finally {
      f.close();
    }
  },
);
