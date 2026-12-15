import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { diseaseHypothesisMessages } from '../../../diseaseHypotheses/diseaseHypothesisMessages';
import type { DiseaseHypothesisRunOutcome } from '../../../diseaseHypotheses/types';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
  period,
  secondJPEG,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { diseaseRunnerWithConversation } from '../diseaseConversationEvidence';

// The reviewed period uses the device time zone, so the label date does too.
const attached = new Intl.DateTimeFormat('en-CA', {
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
}).format(new Date(period.fromInclusive));
type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
type Workflow = Parameters<
  Parameters<typeof diseaseRunnerWithConversation>[0]
>[0];

const hypothesis = {
  missingData: ['기존 한계'],
} as unknown as DiseaseHypothesisRunOutcome;
const result = {
  status: 'workflow',
  result: {
    status: 'result',
    value: { hypotheses: [hypothesis] },
    citations: [],
    coverage: [],
    checkpoint: {},
  },
} as unknown as DiseaseHypothesisRunOutcome;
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

/** Run a new possibility with a synthetic runner that records its workflow. */
async function possibility(f: Fixture) {
  const runner = jest.fn(async (_workflow: Workflow) => result);
  const run = diseaseRunnerWithConversation(
    runner as never,
    f.selected,
    f.photo.controller.signal,
    () => period.toExclusive,
  );
  const workflow = {
    request: '질환 가능성',
    initialEvidence: { items: [], coverage: [], conflicts: [] },
  } as unknown as Workflow;
  const outcome = await run(workflow, undefined);
  expect(runner).toHaveBeenCalledTimes(1);
  return { outcome, workflow: runner.mock.calls[0]![0] };
}

test.each([
  [firstJPEG, '손등의 붉은 부위'],
  [secondJPEG, '팔의 푸른 자국'],
])(
  'a new possibility gets the sent JPEG bytes as dated context it cannot cite',
  async (jpeg, observation) => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [jpeg]);
      const { outcome, workflow } = await possibility(f);
      expect(sentImages(f)).toEqual([[decoded(jpeg)]]);
      const context = (
        workflow.context as { conversationPhotoContext: string[] }
      ).conversationPhotoContext;
      expect(context).toEqual([
        expect.stringMatching(
          new RegExp(
            `^대화 사진 · 첨부일 ${attached} \\(첨부일이며 검사일이 아님\\)`,
          ),
        ),
      ]);
      expect(context[0]).toContain(observation);
      expect(workflow.initialEvidence?.items).toEqual([]);
      const [message] = diseaseHypothesisMessages({
        request: workflow.request,
        context: workflow.context,
        evidence: { items: [], coverage: [], conflicts: [] },
      } as never);
      expect(
        JSON.parse(String((message as { content: string }).content))
          .conversationPhotoContext,
      ).toEqual(context);
      expect(missingData(outcome)).toEqual(['기존 한계']);
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('without an image permission the run continues with a local line and zero image dispatch', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('text');
    await f.add('1', [firstJPEG]);
    const { outcome, workflow } = await possibility(f);
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(workflow.context).toBeUndefined();
    expect(missingData(outcome)).toEqual([
      '기존 한계',
      expect.stringMatching(/^사진 1장.*권한이 없음/),
    ]);
    expect(f.photo.input.confirm).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('meals in the reviewed period are not used and get one local line', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    const photos = [photo('lunch-1', 0, hash('a'))];
    await insertMeal(
      f.archive,
      { ...mealWith('lunch-1', photos), menuItems: [food()] },
      photos,
    );
    const { outcome, workflow } = await possibility(f);
    expect(JSON.stringify(workflow)).not.toContain('김치찌개');
    expect(missingData(outcome)).toEqual([
      '기존 한계',
      '식단 기록 1건은 질환 가능성 검토에 사용하지 않았어요.',
    ]);
  } finally {
    f.close();
  }
});

test('a missing file and the image budget only omit their own photos', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    const three = [firstJPEG, secondJPEG, firstJPEG];
    await f.add('1', three);
    await f.add('2', undefined, 2);
    const { outcome, workflow } = await possibility(f);
    expect(sentImages(f)).toEqual([three.map(decoded)]);
    expect(
      (workflow.context as { conversationPhotoContext: string[] })
        .conversationPhotoContext,
    ).toHaveLength(3);
    expect(missingData(outcome)).toEqual([
      '기존 한계',
      expect.stringMatching(/^사진 2장/),
    ]);
  } finally {
    f.close();
  }
});

test('a used photo that changes during the run makes the result stale and unsaved', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    const runner = jest.fn(async () => {
      f.state.loseProtection();
      return result;
    });
    const outcome = await diseaseRunnerWithConversation(
      runner as never,
      f.selected,
      f.photo.controller.signal,
      () => period.toExclusive,
    )({ request: '질환 가능성' } as unknown as Workflow, undefined);
    expect(runner).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({
      status: 'workflow',
      result: { status: 'stale_evidence' },
    });
  } finally {
    f.close();
  }
});
