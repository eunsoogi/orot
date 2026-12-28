import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, AppState } from 'react-native';
import type { DietMenuAnalysisRequest } from '../dietSession';
import { setupSixMealsBatchFixture } from '../testSupport/dietMenuAnalysisCompletionSupport';
import { mealPhotoAdapters } from '../testSupport/mealPhotoAdapters';
import { text } from '../testSupport/mealMenuRecognitionRunner';

afterEach(() => {
  jest.restoreAllMocks();
});

test('missing Alert callback clears stale copy, moves focus, and exits once via recovery action', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    let lateConfirm: (() => void) | undefined;
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => {
        lateConfirm = () => buttons?.[0]?.onPress?.();
      });
    const focusSpy = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    const { ports, input } = await f.agreedModel(
      mealPhotoAdapters['Apple on-device']!(),
    );
    await f.open(ports, input, {
      mealIds,
      trigger: 'registration',
      next: 'saved',
      homeNotice: 'recovered-notice',
    });

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('diet-analysis-photos')).toBeNull();
    expect(screen.queryByText(/사진 1장 분석 중/)).toBeNull();
    expect(
      screen.getByTestId('diet-analysis-completed-title'),
    ).toHaveTextContent('식사 6개를 저장했어요.');
    expect(screen.getByRole('progressbar').props.accessibilityLabel).toBe(
      '메뉴 찾기 완료',
    );
    expect(screen.getByTestId('diet-analysis-skip')).toHaveTextContent(
      '식단으로 돌아가기',
    );
    await waitFor(() =>
      expect(focusSpy).toHaveBeenCalledWith(expect.anything(), 'focus'),
    );

    await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(f.session.getState().homeNotice).toBe('recovered-notice');
    const focusCallsBeforeLate = focusSpy.mock.calls.length;

    // A late alert callback after manual exit must not navigate twice or refire focus.
    await act(async () => lateConfirm?.());
    expect(f.actions.onBack).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(focusSpy).toHaveBeenCalledTimes(focusCallsBeforeLate);
  } finally {
    f.end();
  }
});

test('Alert throw is not swallowed and leaves a usable recovery exit with homeNotice', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {
      throw new Error('Alert presentation failed');
    });
    const { ports, input } = await f.agreedModel(
      mealPhotoAdapters['Claude API']!(),
    );
    await f.open(ports, input, {
      mealIds,
      trigger: 'registration',
      next: 'saved',
      homeNotice: 'after-alert-error',
    });

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('diet-analysis-photos')).toBeNull();
    expect(
      screen.getByTestId('diet-analysis-completed-title'),
    ).toHaveTextContent('식사 6개를 저장했어요.');
    expect(f.session.getState().homeNotice).toBeNull();

    await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(f.session.getState().homeNotice).toBe('after-alert-error');
  } finally {
    f.end();
  }
});

test('navigation refusal keeps homeNotice until retry succeeds without a second Alert', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => buttons?.[0]?.onPress?.());
    f.actions.onBack.mockResolvedValueOnce(false);
    f.actions.onBack.mockResolvedValueOnce(true);

    const { ports, input } = await f.agreedModel(
      mealPhotoAdapters['Gemini API']!(),
    );
    await f.open(ports, input, {
      mealIds,
      trigger: 'registration',
      next: 'saved',
      homeNotice: 'after-retry-notice',
    });

    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(f.session.getState().homeNotice).toBeNull();
    expect(screen.queryByTestId('diet-analysis-photos')).toBeNull();
    expect(screen.getByTestId('diet-analysis-skip')).toHaveTextContent(
      '식단으로 돌아가기',
    );

    await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(2));
    expect(f.session.getState().homeNotice).toBe('after-retry-notice');
    expect(alertSpy).toHaveBeenCalledTimes(1);
  } finally {
    f.end();
  }
});

test('inactive AppState at run settlement waits for active foreground before Alert', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    let alertState: string | null = null;
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => {
        alertState = AppState.currentState ?? null;
        buttons?.[0]?.onPress?.();
      });
    let resolveRun!: (v: { status: 'finished'; outcomes: [] }) => void;
    const customPorts = {
      check: jest.fn(),
      run: jest.fn(
        input =>
          new Promise<any>(resolve => {
            input.onProgress?.(6, 6);
            resolveRun = resolve;
          }),
      ),
      automatic: jest.fn(),
      setAutomatic: jest.fn(),
      subscribeModel: jest.fn(() => () => undefined),
    };
    const { input } = await f.agreedModel(
      mealPhotoAdapters['Apple on-device']!(),
    );
    await f.open(customPorts as never, input, {
      mealIds,
      trigger: 'registration',
      next: 'saved',
      homeNotice: 'foreground-notice',
    });

    // Reaching 6/6 on progress alone must not alert or leave before run settles.
    expect(alertSpy).not.toHaveBeenCalled();
    expect(f.actions.onBack).not.toHaveBeenCalled();

    await f.leave('inactive');
    await act(async () => resolveRun({ status: 'finished', outcomes: [] }));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('diet-analysis-completed-title'),
    ).toHaveTextContent('식사 6개를 저장했어요.');

    await f.comeBack();
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertState).toBe('active');
    await waitFor(() => expect(f.actions.onBack).toHaveBeenCalledTimes(1));
    expect(f.session.getState().homeNotice).toBe('foreground-notice');
  } finally {
    f.end();
  }
});

test('newer request preserves summary and session.analysis without popping newer screen', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => buttons?.[0]?.onPress?.());
    const held = await f.openHeld({
      mealIds,
      trigger: 'registration',
      next: 'saved',
    });
    for (let i = 1; i <= 5; i++) {
      await waitFor(() => expect(held.sent()).toHaveLength(i));
      await held.answer(text(`메뉴${i}`));
    }
    await waitFor(() => expect(held.sent()).toHaveLength(6));
    const newer: DietMenuAnalysisRequest = {
      ...f.session.getState().analysis!,
      mealIds: [mealIds[0]!],
      next: 'detail',
    };
    await act(async () => f.session.update({ analysis: newer }));
    await held.answer(text('마지막메뉴'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(f.session.getState().analysis).toBe(newer);
    expect(alertSpy).toHaveBeenCalledWith(
      '식사 6개를 저장했어요.',
      '메뉴도 찾아 넣었어요. 맞는지 확인해 주세요.',
      expect.any(Array),
      expect.any(Object),
    );
    expect(f.actions.onBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('diet-analysis-photos')).toBeNull();
  } finally {
    f.end();
  }
});
