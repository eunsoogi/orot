// Native authority persistence is isolated; the real suspend/selection sequence remains.
import '../../../../test-support/mocks/availableAppleOption';
import '../../../../test-support/mocks/safeArea';
import { requestSharedBack } from '../../../../test-support/requestSharedBack';
jest.mock('../../../storage/settingsConsentAuthority', () =>
  jest.requireActual(
    '../../../agent/execution/testSupport/syntheticConsentAuthority',
  ),
);
import { act, fireEvent, waitFor, within } from '@testing-library/react-native';
import type { VisitQuestionRouteGeneration } from '../visitQuestionsRouteOperations';
import {
  readyQuestions,
  createOperations,
  renderIntegratedRoute,
  startGeneration,
} from '../testSupport/visitQuestionsRetentionFixtures';

// Exercise the real screen and route shell, including hidden-page overlay boundaries.
test.each(['review', 'saved'] as const)(
  'keeps the %s action out of evidence and provider overlays, then restores it on return',
  async phase => {
    let finish!: (outcome: VisitQuestionRouteGeneration) => void;
    const operations = createOperations(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    const route = await renderIntegratedRoute(operations);
    await startGeneration(route);
    await act(async () => {
      finish(readyQuestions());
    });
    await waitFor(() =>
      expect(route.getByTestId('next-visit-question-text-0')).toBeTruthy(),
    );
    if (phase === 'saved') {
      await fireEvent.press(route.getByTestId('next-visit-review-save'));
      await waitFor(() =>
        expect(route.queryByTestId('next-visit-question-text-0')).toBeNull(),
      );
    } else {
      await fireEvent.changeText(
        route.getByTestId('next-visit-question-text-0'),
        '돌아와도 유지할 합성 질문',
      );
    }
    const actionId =
      phase === 'review' ? 'next-visit-review-save' : 'next-visit-saved-edit';
    const bar = () =>
      within(route.getByTestId('navigation-bar-native-surface'));
    expect(bar().queryByTestId(actionId)).toBeNull();
    expect(
      within(route.getByTestId('navigation-page-action-surface')).getByTestId(
        actionId,
      ),
    ).toBeTruthy();
    expect(
      within(route.getByTestId('next-visit-questions-scroll')).queryByTestId(
        actionId,
      ),
    ).toBeNull();

    await fireEvent.press(route.getByTestId('next-visit-source-0-0'));
    await waitFor(() =>
      expect(route.getByTestId('ai-feature-source-detail')).toBeTruthy(),
    );
    expect(bar().queryByTestId(actionId)).toBeNull();
    expect(route.queryByTestId(actionId)).toBeNull();
    expect(bar().getByTestId('navigation-back')).toBeTruthy();
    expect(bar().queryByTestId('navigation-home')).toBeNull();
    expect(
      route
        .getByTestId('navigation-bar-native-surface')
        .props.actions.map(
          (action: { readonly testID: string }) => action.testID,
        ),
    ).toEqual(['navigation-back']);
    await fireEvent.press(bar().getByTestId('navigation-back'));
    await waitFor(() => expect(route.getByTestId(actionId)).toBeTruthy());
    if (phase === 'review') {
      expect(
        route.getByTestId('next-visit-question-text-0'),
      ).toHaveDisplayValue('돌아와도 유지할 합성 질문');
      await fireEvent.press(route.getByTestId('next-visit-review-cancel'));
    }

    await fireEvent.press(route.getByTestId('next-visit-provider-select'));
    await waitFor(() =>
      expect(route.getByTestId('provider-selection-screen')).toBeTruthy(),
    );
    expect(bar().queryByTestId(actionId)).toBeNull();
    expect(route.queryByTestId(actionId)).toBeNull();
    expect(bar().queryByTestId('next-visit-generate')).toBeNull();
    await waitFor(() =>
      expect(route.getByTestId('provider-option-0')).toBeTruthy(),
    );
    await fireEvent.press(route.getByTestId('provider-option-0'));
    expect(route.getByTestId('provider-selection-confirm')).toBeTruthy();
    // Commit only the synthetic model choice, then check that returning did not
    // regenerate or save the retained review as a side effect of the overlay.
    await fireEvent.press(route.getByTestId('provider-selection-confirm'));
    await waitFor(() =>
      expect(route.queryByTestId('provider-selection-screen')).toBeNull(),
    );
    expect(
      within(route.getByTestId('navigation-page-action-surface')).getByTestId(
        phase === 'saved' ? 'next-visit-saved-edit' : 'next-visit-generate',
      ),
    ).toBeTruthy();
    expect(operations.generate).toHaveBeenCalledTimes(1);
    expect(operations.save).toHaveBeenCalledTimes(phase === 'saved' ? 1 : 0);
    route.unmount();
  },
);

test('ordinary evidence navigation preserves the selected question and guarded Escape without a discrete Back', async () => {
  let finish!: (outcome: VisitQuestionRouteGeneration) => void;
  const operations = createOperations(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const route = await renderIntegratedRoute(operations, true);
  try {
    await startGeneration(route);
    await act(async () => {
      finish(readyQuestions());
    });
    await waitFor(() =>
      expect(route.getByTestId('next-visit-question-text-0')).toBeTruthy(),
    );
    await fireEvent.changeText(
      route.getByTestId('next-visit-question-text-0'),
      '유지할 합성 질문',
    );
    await fireEvent.press(route.getByTestId('next-visit-source-0-0'));
    await waitFor(() =>
      expect(route.getByTestId('ai-feature-source-detail')).toBeTruthy(),
    );
    const sensor = route
      .getAllByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      })
      .at(-1)!;
    const windowBounds = { x: 0, y: 0, width: 368, height: 800 };
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        windowBounds,
        viewportBounds: windowBounds,
        windowObservationID: 'd9c660be-76b3-45e0-89bd-a5baa7d4cf23',
        safeAreaInsets: { top: 59, bottom: 34, left: 0, right: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        hasHinge: false,
      },
    });
    // No discrete Back on this ordinary pushed source route. The existing
    // guarded accessibility Escape returns to the retained question owner.
    expect(route.queryByTestId('navigation-hosted-route-actions')).toBeNull();
    expect(route.queryByTestId('navigation-back')).toBeNull();
    expect(
      route.getByTestId('navigation-compact-back-gesture-region'),
    ).toBeVisible();
    await requestSharedBack();
    await waitFor(() =>
      expect(route.queryByTestId('ai-feature-source-detail')).toBeNull(),
    );
    expect(route.getByTestId('next-visit-question-text-0')).toHaveDisplayValue(
      '유지할 합성 질문',
    );
    expect(operations.generate).toHaveBeenCalledTimes(1);
    expect(operations.save).not.toHaveBeenCalled();
  } finally {
    await route.unmount();
  }
});
