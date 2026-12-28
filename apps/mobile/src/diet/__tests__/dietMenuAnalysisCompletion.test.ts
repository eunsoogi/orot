import {
  completeDietMenuAnalysis,
  mealsSavedSummary,
} from '../dietMenuAnalysisCompletion';
import {
  createDietSession,
  type DietMenuAnalysisRequest,
} from '../dietSession';
import type { MealMenuRecognitionOutcome } from '../mealMenuRecognition';
import { passedGate } from '../testSupport/dietMenuAnalysisSupport';

const sent = { photoCount: 1, sentCount: 1, usedCount: 1 };
const found = (mealId: string): MealMenuRecognitionOutcome => ({
  ...sent,
  mealId,
  status: 'found',
  added: 1,
  overflow: 0,
});
const notFound = (mealId: string): MealMenuRecognitionOutcome => ({
  ...sent,
  mealId,
  status: 'not_found',
});

test.each([
  ['no analysis', null],
  ['skipped', { status: 'skipped', outcomes: [found('a')] }],
  ['no consent', { status: 'not_consented', outcomes: [] }],
] as const)('%s adds no line', (_name, run) => {
  expect(mealsSavedSummary(run, 2)).toBeUndefined();
});

test('every meal found, some found, none found', () => {
  expect(
    mealsSavedSummary(
      { status: 'finished', outcomes: [found('a'), found('b')] },
      2,
    ),
  ).toBe('메뉴도 찾아 넣었어요. 맞는지 확인해 주세요.');
  expect(
    mealsSavedSummary(
      { status: 'finished', outcomes: [found('a'), notFound('b')] },
      2,
    ),
  ).toBe('식사 1개의 메뉴를 찾아 넣었어요. 1개는 찾지 못했어요.');
  expect(
    mealsSavedSummary({ status: 'finished', outcomes: [notFound('a')] }, 2),
  ).toBe('메뉴는 찾지 못했어요. 식사를 열어 직접 입력할 수 있어요.');
});

test('sign-in and usage limit stops say why', () => {
  expect(
    mealsSavedSummary(
      { status: 'stopped', stopReason: 'auth', outcomes: [] },
      2,
    ),
  ).toBe('AI 계정에 다시 로그인해 주세요.');
  expect(
    mealsSavedSummary(
      { status: 'stopped', stopReason: 'quota', outcomes: [] },
      2,
    ),
  ).toMatch(/^AI 사용 한도에 도달했어요\./);
});

const partly = (mealId: string): MealMenuRecognitionOutcome => ({
  ...found(mealId),
  photoCount: 7,
  sentCount: 6,
  usedCount: 3,
});

test.each([
  [
    'finished',
    undefined,
    '메뉴도 찾아 넣었어요. 맞는지 확인해 주세요.\n사진 8장 중 4장으로 찾았어요.',
  ],
  [
    'stopped',
    'auth',
    '사진 8장 중 4장으로 찾았어요.\nAI 계정에 다시 로그인해 주세요.',
  ],
  ['skipped', undefined, '사진 8장 중 4장으로 찾았어요.'],
  ['not_consented', undefined, '사진 8장 중 4장으로 찾았어요.'],
] as const)(
  'a %s run says how many photos were used when a meal stopped on the way',
  (status, stopReason, summary) => {
    expect(
      mealsSavedSummary(
        { status, stopReason, outcomes: [partly('a'), found('b')] },
        2,
      ),
    ).toBe(summary);
  },
);

test('photos of meals that were never reached count as not used', () => {
  expect(
    mealsSavedSummary(
      { status: 'stopped', stopReason: 'quota', outcomes: [partly('a')] },
      2,
      12,
    ),
  ).toMatch(/^사진 12장 중 3장으로 찾았어요\.\nAI 사용 한도/);
});

const detailRequest = (): DietMenuAnalysisRequest => ({
  mealIds: ['a'],
  trigger: 'registration',
  next: 'detail',
  gate: passedGate(),
});

test.each(['skipped', 'not_consented'] as const)(
  '%s clears the analysis and a previous result while keeping the saved meal open',
  async status => {
    const session = createDietSession('2026-12-07');
    const request = detailRequest();
    session.update({
      openMealId: 'a',
      analysis: request,
      menuResult: {
        ...sent,
        mealId: 'previous',
        trigger: 'manual',
        added: 1,
        overflow: 0,
      },
    });
    const leave = jest.fn(async () => undefined);
    await completeDietMenuAnalysis({
      request,
      run: { status, outcomes: [] },
      session,
      leave,
    });
    expect(session.getState()).toMatchObject({
      openMealId: 'a',
      analysis: null,
      menuResult: null,
      revision: 1,
    });
    expect(leave).toHaveBeenCalledTimes(1);
  },
);

test('a late response cannot close a newer analysis of the same meal', async () => {
  const session = createDietSession('2026-12-07');
  const request = detailRequest();
  const newer = detailRequest();
  session.update({ analysis: newer });
  const leave = jest.fn(async () => undefined);
  await completeDietMenuAnalysis({
    request,
    run: { status: 'finished', outcomes: [found('a')] },
    session,
    leave,
  });
  expect(session.getState().analysis).toBe(newer);
  expect(session.getState().menuResult).toBeNull();
  expect(leave).not.toHaveBeenCalled();
});

test('a skipped request cannot erase the result of a completed retry', async () => {
  const session = createDietSession();
  const older = detailRequest();
  const request = detailRequest();
  session.update({ analysis: older });
  session.update({ analysis: request });
  await completeDietMenuAnalysis({
    request,
    session,
    leave: null,
    run: { status: 'finished', outcomes: [found('a')] },
  });
  const result = session.getState().menuResult;
  expect(result?.added).toBe(1);
  await completeDietMenuAnalysis({
    request: older,
    session,
    leave: null,
    run: { status: 'skipped', outcomes: [] },
  });
  expect(session.getState().menuResult).toBe(result);
});

test('the saved meal detail receives its own auto-fill counts before returning', async () => {
  const session = createDietSession('2026-12-07');
  const request = detailRequest();
  session.update({ analysis: request });
  const expectedResult = {
    mealId: 'a',
    trigger: 'registration',
    added: 2,
    overflow: 3,
    photoCount: 4,
    usedCount: 3,
  };
  const leave = jest.fn(async () => {
    expect(session.getState()).toMatchObject({
      analysis: null,
      menuResult: expectedResult,
      revision: 1,
    });
  });
  await completeDietMenuAnalysis({
    request,
    run: {
      status: 'finished',
      outcomes: [
        found('other'),
        {
          status: 'found',
          mealId: 'a',
          added: 2,
          overflow: 3,
          photoCount: 4,
          sentCount: 3,
          usedCount: 3,
        },
      ],
    },
    session,
    leave,
  });
  expect(leave).toHaveBeenCalledTimes(1);
});
