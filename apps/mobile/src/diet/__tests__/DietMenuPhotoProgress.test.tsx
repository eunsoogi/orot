import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { t } from '../../i18n';
import { DietMenuAnalysisConsent } from '../DietMenuAnalysisConsent';
import { DietMenuRecognitionNotice } from '../DietMenuRecognitionNotice';
import type { DietMenuResult } from '../dietSession';
import { passedGate, pendingRun } from '../testSupport/dietMenuAnalysisSupport';
import { dietMenuAnalysisScreenFixture } from '../testSupport/dietMenuAnalysisScreen';

/** What the person sees and hears while a meal with many photos is analyzed. */
let screens: Awaited<ReturnType<typeof dietMenuAnalysisScreenFixture>>;
beforeEach(async () => {
  screens = await dietMenuAnalysisScreenFixture();
});
afterEach(() => {
  jest.restoreAllMocks();
  screens.fixture.close();
});

async function startedMeal(photos: number) {
  const { fixture, mealIds, request, renderAnalysis } = screens;
  const readMeal = fixture.repository.readMeal.bind(fixture.repository);
  jest.spyOn(fixture.repository, 'readMeal').mockImplementation(async id => {
    const stored = await readMeal(id);
    return (
      stored && {
        ...stored,
        photos: Array.from({ length: photos }, () => stored.photos[0]!),
      }
    );
  });
  const run = pendingRun();
  const view = await renderAnalysis(run.analysis, request());
  const onPhotos = run.analysis.run.mock.calls[0]![0].onPhotos!;
  const reach = (reached: number, usedCount: number, split = photos > 3) =>
    act(async () =>
      onPhotos({
        mealId: mealIds[0]!,
        photoCount: photos,
        reached,
        split,
        soFar: usedCount
          ? {
              mealId: mealIds[0]!,
              status: 'found',
              added: 2,
              overflow: 0,
              photoCount: photos,
              sentCount: usedCount,
              usedCount,
            }
          : null,
      }),
    );
  return { view, reach };
}

test('the progress follows each request without announcing it', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const { reach } = await startedMeal(30);
  const caption = () => screen.getByTestId('diet-analysis-photos');
  await screen.findByText('사진 30장 중 3장 분석 중');
  await reach(3, 0);
  expect(caption()).toHaveTextContent('사진 30장 중 3장 분석 중');
  await reach(6, 3);
  expect(caption()).toHaveTextContent('사진 30장 중 6장 분석 중');
  expect(announce.mock.calls).toEqual([[t('diet.analysis.progressLabel')]]);
});

test.each([1, 2, 3])(
  'a meal of %i photos in one request shows only their number',
  async photos => {
    const { reach } = await startedMeal(photos);
    const caption = () => screen.getByTestId('diet-analysis-photos');
    await screen.findByText(`사진 ${photos}장 분석 중`);
    await reach(photos, 0);
    expect(caption()).toHaveTextContent(`사진 ${photos}장 분석 중`);
  },
);

test('three large photos in two requests show how far they got to the end', async () => {
  const { reach } = await startedMeal(3);
  const caption = () => screen.getByTestId('diet-analysis-photos');
  await reach(2, 0, true);
  expect(caption()).toHaveTextContent('사진 3장 중 2장 분석 중');
  await reach(3, 2, true);
  expect(caption()).toHaveTextContent('사진 3장 중 3장 분석 중');
});

test('skipping hands the names and photos used so far to the meal detail', async () => {
  const { view, reach } = await startedMeal(7);
  await reach(6, 3);
  await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
  await view.unmount();
  expect(screens.fixture.session.getState().menuResult).toMatchObject({
    added: 2,
    photoCount: 7,
    usedCount: 3,
  });
});

async function notice(
  result: Partial<DietMenuResult>,
  reason?: 'auth' | 'timeout',
) {
  const { fixture, mealIds } = screens;
  const stored = (await fixture.repository.readMeal(mealIds[0]!))!;
  await render(
    <DietMenuRecognitionNotice
      stored={{
        ...stored,
        menuRecognition: reason
          ? { status: 'failed', reason, finishedAt: '2026-12-07T05:00:00.000Z' }
          : null,
      }}
      result={{
        mealId: mealIds[0]!,
        trigger: 'manual',
        added: 2,
        overflow: 0,
        photoCount: 7,
        usedCount: 3,
        ...result,
      }}
      session={fixture.session}
      actions={fixture.actions}
      retrying={false}
      onRetry={jest.fn()}
    />,
  );
  return screen.getByTestId('diet-menu-result');
}

test('the result names the photos used only after a stop on the way', async () => {
  expect(await notice({})).toHaveTextContent(
    /2개를 넣었어요\.\s*사진 7장 중 3장으로 찾았어요\./,
  );
  await screen.unmount();
  expect(await notice({ usedCount: 7 })).not.toHaveTextContent(/사진/);
});

test('an account failure keeps its text and action below what was found', async () => {
  expect(await notice({}, 'auth')).toHaveTextContent(
    /사진 7장 중 3장으로 찾았어요\.\s*AI 계정에 다시 로그인해 주세요\./,
  );
  expect(screen.getByTestId('diet-menu-open-accounts')).toBeTruthy();
});

test('a timeout stored by an earlier version offers the search again', async () => {
  const shown = await notice({ added: 0 }, 'timeout');
  expect(shown).toHaveTextContent(/^사진 7장 중 3장으로 찾았어요\./);
  expect(shown).not.toHaveTextContent(/새로 찾은 메뉴가 없어요/);
  expect(screen.getByTestId('diet-menu-retry')).toBeTruthy();
});

test.each([undefined, 'on-device', 'remote'] as const)(
  'the consent names every photo and the split with one text for every model (%s)',
  async destination => {
    await render(
      <DietMenuAnalysisConsent
        input={{ ...passedGate('consent_required').input, destination }}
        agreeing={false}
        failed={false}
        onAgree={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    expect(
      screen.getByText(
        '등록하는 식사의 사진 전부\n사진이 많으면 여러 번 나눠 분석하며, 선택한 모델에 따라 이용료가 늘 수 있어요.',
      ),
    ).toBeTruthy();
  },
);
