import { fireEvent, render } from '@testing-library/react-native';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { t } from '../../i18n';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { DietMenuAnalysisProgress } from '../DietMenuAnalysisProgress';

test('progress keeps the ring, caption and skip still when they fit and only scrolls for overflow', async () => {
  const input = await resolveFeaturePhotoInput(
    appleImageInputFixture().onDevice,
  );
  if (input.status !== 'supported') throw new Error(input.status);
  const onSkip = jest.fn();
  const view = await render(
    <DietMenuAnalysisProgress
      finished={0}
      total={1}
      photoCount={2}
      onSkip={onSkip}
    />,
  );
  const viewport = () => view.getByTestId('diet-analysis-progress-viewport');
  const page = view.getByTestId('diet-analysis-progress-page');
  const layout = (height: number) => ({
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
  });
  await fireEvent(
    view.getByTestId('diet-analysis-stage'),
    'layout',
    layout(340),
  );
  await fireEvent(viewport(), 'layout', layout(620));
  await fireEvent(page, 'layout', layout(600));
  expect(viewport().props.scrollEnabled).toBe(false);
  expect(viewport().props.showsVerticalScrollIndicator).toBe(false);
  expect(view.getByLabelText(t('diet.analysis.progressLabel'))).toBeTruthy();
  expect(view.queryByTestId('diet-analysis-recipient')).toBeNull();
  expect(view.queryByText(new RegExp(input.providerName))).toBeNull();
  expect(view.getByTestId('classification-moving-stage')).toBeTruthy();
  expect(
    view.getByText(t('diet.analysis.photosAnalyzingOnDevice', { count: 2 })),
  ).toBeTruthy();

  await fireEvent(page, 'layout', layout(710));
  expect(viewport().props.scrollEnabled).toBe(true);
  expect(viewport().props.showsVerticalScrollIndicator).toBe(false);
  await fireEvent.press(view.getByTestId('diet-analysis-skip'));
  expect(onSkip).toHaveBeenCalledTimes(1);

  await fireEvent(viewport(), 'layout', layout(730));
  expect(viewport().props.scrollEnabled).toBe(false);
  await view.unmount();
});

test('single-meal completion stops the indeterminate spinner and reflects actionDisabled', async () => {
  const onSkip = jest.fn();
  const view = await render(
    <DietMenuAnalysisProgress
      finished={0}
      total={1}
      photoCount={1}
      completion={{
        title: '식사 1개를 저장했어요.',
        actionTitle: '식단으로 돌아가기',
        actionDisabled: true,
      }}
      onSkip={onSkip}
    />,
  );
  expect(view.queryByText('…')).toBeNull();
  expect(view.getByRole('progressbar').props.accessibilityValue).toEqual({
    min: 0,
    max: 100,
    now: 100,
  });
  expect(
    view.getByTestId('diet-analysis-skip').props.accessibilityState?.disabled,
  ).toBe(true);
  await view.unmount();
});
