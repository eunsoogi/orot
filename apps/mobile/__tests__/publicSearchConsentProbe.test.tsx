import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { PublicSearchConsentProbe } from '../e2e/publicSearchConsentProbe';
import { apple } from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';

test('the native public-search probe sends nothing until the settings grant exists and never opens a chat modal', async () => {
  const view = await render(<PublicSearchConsentProbe option={apple} />);
  const status = () => view.getByTestId('public-search-probe-status');
  expect(status()).toHaveTextContent('idle · provider sends: 0');

  await fireEvent.press(view.getByTestId('public-search-probe-start'));
  await waitFor(() =>
    expect(status()).toHaveTextContent('consent_required · provider sends: 0'),
  );
  expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();

  await fireEvent.press(view.getByTestId('public-search-probe-grant'));
  expect(status()).toHaveTextContent('granted · provider sends: 0');
  await fireEvent.press(view.getByTestId('public-search-probe-start'));
  await waitFor(() =>
    expect(status()).toHaveTextContent('success · provider sends: 1'),
  );
  expect(view.queryByTestId('inference-disclosure-sheet')).toBeNull();
});
