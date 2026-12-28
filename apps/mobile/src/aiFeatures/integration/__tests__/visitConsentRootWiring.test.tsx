// Synthetic root wiring: no provider dispatch or protected database access.
import '../../../../test-support/mocks/safeArea';
jest.mock('../continuousSessionOption', () => ({
  continuousSessionOption: () => ({}),
}));
const mockFlowScreen = jest.fn((_props: object) => null);
jest.mock('../AiFeatureFlowScreen', () => ({
  AiFeatureFlowScreen: (props: object) => mockFlowScreen(props),
}));
import { render } from '@testing-library/react-native';
import * as inferenceConsent from '../../../agent/execution/useInferenceConsent';
import { AiFeatureRoute } from '../AiFeatureRoute';

afterEach(() => jest.restoreAllMocks());
test('the real root passes the full settings consent port to its screens', async () => {
  const consent = {
    authorize: jest.fn(async () => 'renewal_required' as const),
    isAuthorizationCurrent: jest.fn(() => false),
    subscribeAuthorizationInvalidation: jest.fn(() => () => {}),
  };
  jest
    .spyOn(inferenceConsent, 'useInferenceConsent')
    .mockReturnValue({ consent, disclosureSheet: null });
  await render(
    <AiFeatureRoute initialRoute="visit-questions" onBack={jest.fn()} />,
  );
  expect(mockFlowScreen).toHaveBeenCalledWith(
    expect.objectContaining({ consent }),
  );
  expect(consent.authorize).not.toHaveBeenCalled();
});
