import '../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openDisclosureFullText } from '../../src/agent/execution/testSupport/consentSheet';
import { ExternalConsentProbe } from '../externalConsentProbeEntry';
import { selectTestRoute } from '../testRoute';

jest.mock('../../src/agent/polyfills', () => ({}));

test('the native scenario name opens this probe', async () => {
  expect(selectTestRoute({ OROT_TEST_SCENARIO: 'external-consent' })).toBe(
    'external-consent',
  );
  expect(() =>
    ExternalConsentProbe({ settings: { OROT_EXTERNAL_CONSENT: 'other' } }),
  ).toThrow('Unsupported external consent scenario');
});

test.each([
  ['all-groups', 6, 0],
  ['all-groups-with-vendor', 6, 1],
  ['voice-tools', 1, 0],
  ['literature', 1, 0],
])(
  '%s shows the production consent and closes on Cancel',
  async (consent, groups, vendorLines) => {
    await render(
      <ExternalConsentProbe settings={{ OROT_EXTERNAL_CONSENT: consent }} />,
    );
    await screen.findByTestId('inference-disclosure-allow');
    expect(
      screen.queryAllByTestId('inference-disclosure-vendor-line'),
    ).toHaveLength(vendorLines);
    await openDisclosureFullText();
    expect(screen.getAllByTestId(/^inference-disclosure-group-/)).toHaveLength(
      groups,
    );
    await fireEvent.press(screen.getByTestId('inference-disclosure-cancel'));
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
  },
);
