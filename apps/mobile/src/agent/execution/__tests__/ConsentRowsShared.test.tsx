import '../../../../test-support/mocks/safeArea';
import { render, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { SettingsPermissionList } from '../../../routes/SettingsPermissionList';
import { unifiedConsentChoicesStore } from '../../../storage/unifiedConsentChoices';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { tallestConsent } from '../testSupport/tallestConsent';
import { UnifiedConsentManagementSection } from '../UnifiedConsentManagementSection';

jest.mock('../../../storage/storedTransferConsent', () => ({
  transferConsentStored: async () => false,
  subscribeTransferConsents: () => () => {},
}));
jest.mock('../overseasTransferSelection', () => ({
  overseasTransferSelected: async () => false,
}));

type Host = ReturnType<typeof screen.getByTestId>;
const style = ({ props }: Host) => StyleSheet.flatten(props.style);
const host = (node: unknown) => node as Host;
/** The surface of a group, the frame of its first row and its dividers. */
const group = (id: string) => {
  const surface = screen.getByTestId(id);
  return {
    surface: style(surface),
    frame: style(host(host(surface.children[0]).children[0])),
    dividers: within(surface)
      .queryAllByTestId('settings-row-divider', {
        includeHiddenElements: true,
      })
      .map(style),
  };
};

const window = Dimensions.get('window');
beforeEach(() => Dimensions.set({ window: { ...window, fontScale: 1 } }));
afterEach(() => {
  jest.restoreAllMocks();
  Dimensions.set({ window });
});

test('the sheet and the settings draw a consent with the group of the ordinary rows', async () => {
  const ordinary = await render(<SettingsPermissionList />);
  const permissions = group('settings-privacy-permissions');
  expect(permissions.dividers).toHaveLength(3);
  await ordinary.unmount();

  const sheet = await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={jest.fn()}
    />,
  );
  await screen.findByTestId('inference-disclosure-overseas-transfer-checkbox');
  const items = group('inference-disclosure-items');
  expect(items).toEqual({
    ...permissions,
    dividers: permissions.dividers.slice(0, 1),
  });
  expect(group('inference-disclosure-recipients')).toEqual({
    ...permissions,
    dividers: [],
  });
  const row = (id: string) =>
    JSON.stringify(
      [`${id}-checkbox`, `${id}-detail`].map(part =>
        look(screen.getByTestId(part)),
      ),
    );
  const onSheet = row('inference-disclosure-overseas-transfer');
  const transferOnSheet = row('inference-disclosure-transfer');
  const caption = style(screen.getByTestId('inference-disclosure-caption'));
  await sheet.unmount();

  jest
    .spyOn(unifiedConsentChoicesStore, 'read')
    .mockResolvedValue({ overseasTransfer: false });
  await render(
    <UnifiedConsentManagementSection
      onOpenOverseasNotice={jest.fn()}
      onOpenTransferNotice={jest.fn()}
    />,
  );
  expect(group('unified-consent-rows')).toEqual(items);
  expect(row('unified-consent-transfer')).toBe(transferOnSheet);
  expect(row('unified-consent-overseas-transfer')).toBe(onSheet);
  expect(style(screen.getByTestId('unified-consent-caption'))).toEqual(caption);
});

/** Styles and texts of an element, without the dimmed box of a disabled row. */
function look(node: Host): unknown {
  return {
    style: { ...style(node), opacity: undefined },
    children: node.children.map(child =>
      typeof child === 'string' ? child : look(child),
    ),
  };
}
