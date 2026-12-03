import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  NativeCanonicalQueueFixtureControls,
  type CanonicalQueueFixture,
} from '../e2e/NativeCanonicalQueueFixtureControls';
import { runComposedCanonicalOpenProbe } from '../e2e/settingsConsentCanonicalQueueProbe';

jest.mock('../e2e/settingsConsentNativeStore', () => ({}));
jest.mock('../e2e/settingsConsentCanonicalQueueProbe', () => ({
  ...jest.requireActual('../e2e/settingsConsentCanonicalQueueProbe'),
  runComposedCanonicalOpenProbe: jest.fn(),
}));

test('the composed entry distinguishes revoked consent before native dispatch from native failure', async () => {
  const identifier =
    'test-settings-consent-56cffa6c-5895-4918-a211-d6b1683cfdfb';
  const scenario = 'open-headless-granted';
  const status = () => screen.getByTestId('settings-canonical-open-status');
  const open = () =>
    fireEvent.press(screen.getByTestId('settings-canonical-' + scenario));
  const bridge = jest.mocked(runComposedCanonicalOpenProbe);
  bridge.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  let consentCurrent = true;
  const fixture: CanonicalQueueFixture = {
    identifier,
    owner: () => true,
    coordinator: {
      async invoke(_request, dispatch) {
        return consentCurrent && (await dispatch());
      },
      approve: jest.fn(),
    },
  };
  const view = await render(
    <NativeCanonicalQueueFixtureControls fixture={fixture} />,
  );
  try {
    await open();
    expect(await screen.findByText(scenario + '-passed')).toBe(status());
    expect(bridge).toHaveBeenCalledWith(identifier, scenario);

    await open();
    expect(await screen.findByText('failed')).toBe(status());
    expect(bridge).toHaveBeenCalledTimes(2);

    // Keep the same button and owner while withdrawing just the consent.
    consentCurrent = false;
    await open();
    expect(await screen.findByText(scenario + '-blocked')).toBe(status());
    expect(bridge).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
  }
});
