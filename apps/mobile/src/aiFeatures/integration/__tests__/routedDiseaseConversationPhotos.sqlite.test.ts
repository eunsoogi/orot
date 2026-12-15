import { insertMeal } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
  period,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { conversationTaskInput } from '../../../ragConversation/conversationEntryContext';
import { conversationWorkflowContext } from '../../../ragConversation/conversationWorkflowContext';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import type { RagConversationRunOptions } from '../../../ragConversation/service';
import { requestsRoutedPossibilityReport } from '../../../ragConversation/structuredPossibilityReport';
import { captureColdRagConversationState } from '../coldRagConversationState';
import { routedDiseaseConversationPhotos } from '../routedDiseaseConversationPhotos';

type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
const question = '질환 가능성을 검토해 주세요.';
const answer = {
  status: 'answer',
  answer: '검토 보고서',
  citations: [],
} as unknown as RagConversationOutcome;
/** A Conversation-requested Disease report: the explicit Analyze choice. */
const report = {
  question,
  entryIntent: 'possibilities',
  explicitPossibilityChoice: true,
  previousMessages: [],
  workflow: {},
} as unknown as RagConversationRunOptions;
/** The same request on a turn with a newly attached photo. */
const photoTurn = {
  ...report,
  photoEvidence: [{ evidenceId: 'photo-1' }],
  workflow: { photoInput: { evidenceIds: ['photo-1'] } },
} as unknown as RagConversationRunOptions;
const sentImages = (f: Fixture) =>
  f.photo.startPhotoResponse.mock.calls.map(([, , { directPhoto }]) =>
    'jpegBase64s' in directPhoto
      ? directPhoto.jpegBase64s.map(decoded)
      : 'jpegBase64' in directPhoto
        ? [decoded(directPhoto.jpegBase64)]
        : [],
  );

/** Run the routed wrapper over a synthetic main run that records its input. */
async function routed(
  f: Fixture,
  options: RagConversationRunOptions,
  during?: () => unknown,
) {
  const main = jest.fn(async (_options: RagConversationRunOptions) => {
    await during?.();
    return answer;
  });
  const outcome = await routedDiseaseConversationPhotos(
    main as never,
    f.selected,
    f.photo.controller.signal,
    () => period.toExclusive,
  )(options, {});
  expect(main).toHaveBeenCalledTimes(1);
  return { outcome, options: main.mock.calls[0]![0] };
}

test('a Conversation-requested report gets earlier photos once as context it cannot cite', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    const run = await routed(f, report);
    expect(sentImages(f)).toEqual([[decoded(firstJPEG)]]);
    const context = conversationWorkflowContext(run.options);
    // Still the routed report, never the photo-reading task.
    expect(requestsRoutedPossibilityReport({ context })).toBe(true);
    expect(context).not.toHaveProperty('photoAttachment');
    const input = conversationTaskInput(question, context, []);
    expect(input.conversationPhotoContext).toEqual([
      expect.stringContaining('손등의 붉은 부위'),
    ]);
    expect(input.conversationPhotoContext![0]).toMatch(/^대화 사진 · 첨부일/);
    expect(input).not.toHaveProperty('attachmentIntent');
    expect(JSON.stringify(input)).not.toContain('photo-reply');
    // The report lists the photo it used as an app-written line.
    expect(run.outcome).toEqual({
      ...answer,
      answer: expect.stringMatching(
        /^검토 보고서\n\n이 결과에 참고한 사진: 대화 사진 · 첨부일 \d{4}-\d{2}-\d{2} 1장$/,
      ),
    });
    expect(f.photo.input.confirm).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('a new photo turn starts no earlier-photo step and cannot carry its context', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    const run = await routed(f, photoTurn);
    // No historical read or dispatch: the new photo is the turn's only image.
    expect(f.read).not.toHaveBeenCalled();
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(run.options).toBe(photoTurn);
    // Even a supplied value cannot reach that turn's model input.
    const context = conversationWorkflowContext({
      ...photoTurn,
      conversationPhotoContext: ['대화 사진'],
    });
    expect(requestsRoutedPossibilityReport({ context })).toBe(false);
    expect(context).not.toHaveProperty('conversationPhotoContext');
    expect(
      conversationTaskInput(
        question,
        { intent: 'possibilities', conversationPhotoContext: ['대화 사진'] },
        [],
      ),
    ).toHaveProperty('conversationPhotoContext');
    expect(
      conversationTaskInput(
        question,
        {
          intent: 'possibilities',
          photoAttachment: true,
          conversationPhotoContext: ['대화 사진'],
        },
        [],
      ),
    ).not.toHaveProperty('conversationPhotoContext');
  } finally {
    f.close();
  }
});

test('an ordinary possibilities follow-up is not a report and reads no photo', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    const followUp = { ...report, explicitPossibilityChoice: false };
    const run = await routed(f, followUp as RagConversationRunOptions);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(run.options).toBe(followUp);
  } finally {
    f.close();
  }
});

test('without an image permission the report sends no image and adds a local line', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('text');
    await f.add('1', [firstJPEG]);
    const run = await routed(f, report);
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(run.options).not.toHaveProperty('conversationPhotoContext');
    expect(run.outcome).toMatchObject({
      status: 'answer',
      answer: expect.stringMatching(/^검토 보고서\n\n사진 1장.*권한이 없음/),
    });
  } finally {
    f.close();
  }
});

test('meals are not used and get one local line', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    const photos = [photo('lunch-1', 0, hash('a'))];
    await insertMeal(
      f.archive,
      { ...mealWith('lunch-1', photos), menuItems: [food()] },
      photos,
    );
    const run = await routed(f, report);
    expect(JSON.stringify(run.options)).not.toContain('김치찌개');
    expect(run.outcome).toMatchObject({
      answer:
        '검토 보고서\n\n식단 기록 1건은 질환 가능성 검토에 사용하지 않았어요.',
    });
  } finally {
    f.close();
  }
});

test('a used photo that changes during the run makes the report stale and unsaved', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    const run = await routed(f, report, () => f.state.loseProtection());
    expect(run.options.conversationPhotoContext).toHaveLength(1);
    expect(run.outcome).toEqual({
      status: 'failure',
      kind: 'stale_evidence',
      discardUnverifiedDraft: true,
    });
  } finally {
    f.close();
  }
});

test('a run with earlier photo context is never written for a cold restore', async () => {
  await expect(
    captureColdRagConversationState({
      options: {
        context: { intent: 'possibilities', conversationPhotoContext: ['x'] },
      },
    } as never),
  ).rejects.toThrow('Conversation photo context requires a fresh protected');
});

/** QA 67a1a6cd: the routed context passes the same visible-feature step. */
test.each(['푸른 자국', '팔의 원형 자국'])(
  'a condition named with a body location never reaches the routed context, and %s stays',
  async visible => {
    const f = await openPhotoAnalysis({
      reply: () => JSON.stringify(['입술 헤르페스 확정', visible]),
    });
    try {
      await f.approve();
      await f.add('1', [firstJPEG, firstJPEG]);
      const run = await routed(f, report);
      const context = conversationWorkflowContext(run.options);
      const lines = JSON.stringify(
        conversationTaskInput(question, context, []).conversationPhotoContext,
      );
      expect(lines).toContain(visible);
      expect(lines).not.toContain('헤르페스');
    } finally {
      f.close();
    }
  },
);
