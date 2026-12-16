import '../../../test-support/mocks/navigationLeaveRegistration';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  captureEnabledButton,
} from '../../../test-support/displayTransitions';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { announceMealsSaved } from '../dietPrompts';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import { dietMenuAnalysisScreenFixture } from '../testSupport/dietMenuAnalysisScreen';

jest.mock('../dietPrompts', () => ({
  announceMealsSaved: jest.fn(async () => undefined),
}));

let screenFixture: Awaited<ReturnType<typeof dietMenuAnalysisScreenFixture>>;
let fixture: typeof screenFixture.fixture;
let mealIds: readonly string[];
let request: typeof screenFixture.request;
let renderAnalysis: typeof screenFixture.renderAnalysis;

beforeEach(async () => {
  jest.mocked(announceMealsSaved).mockClear();
  screenFixture = await dietMenuAnalysisScreenFixture();
  ({ fixture, mealIds, request, renderAnalysis } = screenFixture);
});

afterEach(() => fixture.close());

test('consent: agreeing records it and starts the requests', async () => {
  const analysis = fakeDietMenuAnalysis();
  await renderAnalysis(
    analysis,
    request({ gate: passedGate('consent_required') }),
  );
  expect(
    screen.getByTestId('diet-analysis-consent-recipient'),
  ).toHaveTextContent(/Synthetic recipient/);
  expect(analysis.run).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('diet-analysis-consent-accept'));
  await waitFor(() => expect(analysis.run).toHaveBeenCalledTimes(1));
  expect(analysis.agree.mock.calls[0]![0]).toMatchObject({
    providerName: 'Synthetic provider',
    modelName: 'Synthetic model',
  });
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
  expect(fixture.session.getState().analysis).toBeNull();
});

test('consent: a failed save keeps the step and explains it', async () => {
  const analysis = fakeDietMenuAnalysis();
  analysis.agree.mockResolvedValue(false);
  await renderAnalysis(
    analysis,
    request({ gate: passedGate('consent_required') }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-consent-accept'));
  expect(
    await screen.findByText('동의를 저장하지 못했어요. 다시 시도해 주세요.'),
  ).toBeVisible();
  expect(analysis.run).not.toHaveBeenCalled();
  expect(fixture.actions.onBack).not.toHaveBeenCalled();
});

test('consent: skipping turns automatic analysis off and sends nothing', async () => {
  const analysis = fakeDietMenuAnalysis();
  await renderAnalysis(
    analysis,
    request({
      mealIds,
      trigger: 'registration',
      next: 'saved',
      gate: passedGate('consent_required'),
    }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-consent-skip'));
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
  expect(analysis.decline).toHaveBeenCalledTimes(1);
  expect(analysis.run).not.toHaveBeenCalled();
});

test('declining locks both choices until the preference is saved', async () => {
  const analysis = fakeDietMenuAnalysis();
  let finish!: () => void;
  analysis.decline.mockImplementation(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  await renderAnalysis(
    analysis,
    request({ gate: passedGate('consent_required') }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-consent-skip'));
  await fireEvent.press(screen.getByTestId('diet-analysis-consent-accept'));
  await fireEvent.press(screen.getByTestId('diet-analysis-consent-skip'));
  expect(analysis.decline).toHaveBeenCalledTimes(1);
  expect(analysis.agree).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(analysis.run).not.toHaveBeenCalled();
  expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
});

test('Settings consent: agreeing turns it on and returns without sending', async () => {
  const analysis = fakeDietMenuAnalysis();
  await renderAnalysis(
    analysis,
    request({
      mealIds: [],
      trigger: 'registration',
      next: 'settings',
      gate: passedGate('consent_required'),
    }),
  );
  await fireEvent.press(screen.getByTestId('diet-analysis-consent-accept'));
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
  expect(analysis.agree).toHaveBeenCalledTimes(1);
  expect(analysis.run).not.toHaveBeenCalled();
  expect(announceMealsSaved).not.toHaveBeenCalled();
});

test.each(['inactive', 'background', 'lock'])(
  'only a new explicit consent after %s starts one live request',
  async mode => {
    const app = captureDisplayTransitions();
    const scene = installOverviewNativeSceneFixture({
      protectedDataAvailable: async () => true,
    });
    const analysis = fakeDietMenuAnalysis();
    const consent = () => screen.getByTestId('diet-analysis-consent-accept');
    try {
      await renderAnalysis(
        analysis,
        request({ gate: passedGate('consent_required') }),
      );
      const check = captureEnabledButton(consent);
      if (mode === 'lock') {
        await act(() => app.lock());
        await fireEvent.press(consent());
        check();
        await act(() => app.unlock());
      } else {
        await act(() => app.move('inactive'));
        await fireEvent.press(consent());
        check();
        if (mode === 'background') {
          await act(() => app.move('background'));
          check();
        }
        await act(() => app.move('active'));
      }
      check();
      expect(analysis.agree).not.toHaveBeenCalled();
      expect(analysis.run).not.toHaveBeenCalled();
      expect(fixture.actions.onBack).not.toHaveBeenCalled();

      await fireEvent.press(consent());
      expect(analysis.agree).toHaveBeenCalledTimes(1);
      expect(analysis.run).toHaveBeenCalledTimes(1);
      expect(analysis.run.mock.calls[0]![0].signal.aborted).toBe(false);
      expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
    } finally {
      scene.restore();
      app.restore();
    }
  },
);

test.each(['background', 'lock'])(
  'an interrupted consent cannot send on %s return, and a later tap owns fresh access',
  async mode => {
    const app = captureDisplayTransitions();
    const available = jest.fn(async () => true);
    const scene = installOverviewNativeSceneFixture({
      protectedDataAvailable: available,
    });
    const analysis = fakeDietMenuAnalysis();
    let finish!: (value: boolean) => void;
    analysis.agree.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
    const accept = () => screen.getByTestId('diet-analysis-consent-accept');
    try {
      await renderAnalysis(
        analysis,
        request({ gate: passedGate('consent_required') }),
      );
      await fireEvent.press(accept());
      expect(analysis.agree).toHaveBeenCalledTimes(1);
      if (mode === 'background') {
        await act(() => app.move('background'));
        await act(() => app.move('active'));
      } else {
        await act(() => app.lock());
        await act(() => app.unlock());
      }
      await act(() => finish(true));
      expect(accept()).toBeEnabled();
      expect(analysis.run).not.toHaveBeenCalled();
      expect(fixture.actions.onBack).not.toHaveBeenCalled();
      expect(available).toHaveBeenCalledTimes(1);

      available.mockResolvedValueOnce(false);
      await fireEvent.press(accept());
      expect(analysis.agree).toHaveBeenCalledTimes(1);
      expect(analysis.run).not.toHaveBeenCalled();
      expect(fixture.actions.onBack).not.toHaveBeenCalled();

      await fireEvent.press(accept());
      expect(available).toHaveBeenCalledTimes(3);
      expect(analysis.agree).toHaveBeenCalledTimes(2);
      expect(analysis.run).toHaveBeenCalledTimes(1);
      expect(analysis.run.mock.calls[0]![0].signal.aborted).toBe(false);
      expect(fixture.actions.onBack).toHaveBeenCalledTimes(1);
    } finally {
      scene.restore();
      app.restore();
    }
  },
);
