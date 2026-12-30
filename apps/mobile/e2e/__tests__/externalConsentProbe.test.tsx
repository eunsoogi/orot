import '../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { openDisclosureFullText } from '../../src/agent/execution/testSupport/consentSheet';
import {
  attached,
  ordinary,
} from '../../src/navigation/testSupport/physicalRailHarness';
import { inferenceConsentReceipts } from '../../src/storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../src/storage/unifiedConsentChoices';
import {
  ExternalConsentProbe,
  StoredConsents,
} from '../externalConsentProbeEntry';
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
    // Before the navigation is measured the full text could open without its close control.
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent: attached('right', ordinary) },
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

test('the stored consents of the next launch are written before they are reported', async () => {
  let finish!: () => void;
  const choose = jest
    .spyOn(unifiedConsentChoicesStore, 'choose')
    .mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        }),
    );
  const save = jest.spyOn(inferenceConsentReceipts, 'save').mockResolvedValue();
  await render(<StoredConsents />);
  expect(save.mock.calls.map(([digest]) => digest)).toEqual(['0'.repeat(64)]);
  expect(choose.mock.calls).toEqual([[{ overseasTransfer: true }]]);
  expect(screen.queryByTestId('external-consent-stored')).toBeNull();
  await act(async () => finish());
  expect(screen.getByTestId('external-consent-stored')).toBeTruthy();
});
