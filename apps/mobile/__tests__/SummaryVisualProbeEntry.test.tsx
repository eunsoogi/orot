import '../test-support/mocks/safeArea';
import { render, screen } from '@testing-library/react-native';
import { AppRegistry, NativeModules } from 'react-native';

jest.mock('react-native-get-random-values', () => ({}));

const previousMock = NativeModules.OrotAppleModelMock;
const register = jest.spyOn(AppRegistry, 'registerComponent');
// The UI tests launch this entry. Only the native bridges are replaced here.
require('../e2e/summaryVisualProbeEntry');
const Probe = register.mock.calls.at(-1)![1]();
register.mockRestore();

afterEach(() => {
  NativeModules.OrotAppleModelMock = previousMock;
});

test('the probe opens its picker once the setup is done', async () => {
  NativeModules.OrotAppleModelMock = { configure: async () => undefined };
  const view = await render(<Probe />);
  expect(await screen.findByTestId('summary-visual-literature')).toBeVisible();
  expect(screen.queryByTestId('summary-visual-fixture-state')).toBeNull();
  await view.unmount();
});

test('a failed setup shows the label that ends the UI test wait', async () => {
  NativeModules.OrotAppleModelMock = {
    configure: async () => {
      throw new Error('Synthetic setup failure');
    },
  };
  const view = await render(<Probe />);
  expect(
    await screen.findByTestId('summary-visual-fixture-state'),
  ).toHaveTextContent('Synthetic literature setup failed');
  expect(screen.queryByTestId('summary-visual-picker')).toBeNull();
  await view.unmount();
});
