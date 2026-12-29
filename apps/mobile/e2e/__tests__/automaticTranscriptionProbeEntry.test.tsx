import '../../test-support/mocks/safeArea';
import { render, screen } from '@testing-library/react-native';
import { ProbeEntry } from '../automaticTranscriptionProbeEntry';

jest.mock('react-native-get-random-values', () => ({}));
jest.mock('../../src/agent/polyfills', () => ({}));
jest.mock('../automaticTranscriptionProbeSupport', () => ({
  prepareAutomaticProbe: async () => {
    throw new Error('Synthetic database open failed');
  },
}));

// The fail-fast XCTest prints the phase snapshot before it can read another element.
test('the failed phase label includes the saved preparation error', async () => {
  await render(<ProbeEntry />);
  const result = screen.getByTestId('automatic-transcription-result').props
    .accessibilityLabel;
  expect(JSON.parse(result).message).toBe(
    'Error: Synthetic database open failed',
  );
  expect(
    screen.getByTestId('automatic-transcription-phase'),
  ).toHaveAccessibleName(`failed: ${result}`);
});
