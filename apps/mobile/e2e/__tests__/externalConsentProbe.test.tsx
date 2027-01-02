import '../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openDisclosureFullText } from '../../src/agent/execution/testSupport/consentSheet';
import {
  attached,
  ordinary,
} from '../../src/navigation/testSupport/physicalRailHarness';
import { ExternalConsentProbe } from '../externalConsentProbeEntry';
import { t } from '../../src/i18n';

jest.mock('../../src/agent/polyfills', () => ({}));

test.each([
  ['all-groups', 6, 0],
  ['all-groups-with-vendor', 6, 2],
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
    const notices = screen.queryAllByTestId('inference-disclosure-vendor-line');
    expect(notices).toHaveLength(vendorLines);
    if (vendorLines) {
      expect(notices[0]).toHaveTextContent(
        t('apiKeyProvider.selectionPaidRegion'),
        { exact: true },
      );
      expect(notices[1]).toHaveTextContent(
        t('apiKeyProvider.selectionFreeTierLine'),
        { exact: true },
      );
    }
    await openDisclosureFullText();
    const fullNotices = screen.queryAllByTestId(
      'inference-disclosure-vendor-notice',
    );
    expect(fullNotices).toHaveLength(vendorLines);
    if (vendorLines) {
      expect(fullNotices[0]).toHaveTextContent(
        t('apiKeyProvider.selectionPaidRegion'),
        { exact: true },
      );
      expect(fullNotices[1]).toHaveTextContent(
        t('apiKeyProvider.selectionFreeTier'),
        { exact: true },
      );
    }
    expect(screen.getAllByTestId(/^inference-disclosure-group-/)).toHaveLength(
      groups,
    );
    await fireEvent.press(screen.getByTestId('inference-disclosure-cancel'));
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
  },
);
