import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { announceMealsSaved } from '../dietPrompts';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../testSupport/dietMenuAnalysisSupport';
import { dietMenuAnalysisScreenFixture } from '../testSupport/dietMenuAnalysisScreen';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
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
