import '../../../test-support/mocks/navigationLeaveRegistration';
import { mealPhotoSettingsFixture } from '../../diet/testSupport/mealPhotoSettingsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert, ScrollView, Text } from 'react-native';
import {
  isMealRecordSharingOn,
  writeMealRecordSharing,
} from '../../agent/execution/mealRecordSharing';
import { agreeToMealPhotos } from '../../diet/testSupport/agreeToMealPhotos';
import { useNavigationLeaveStateRegistration } from '../../navigation';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { SettingsPrivacyPolicyRoute } from '../SettingsPrivacyPolicyRoute';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

const overseas = 'unified-consent-overseas-transfer-checkbox';
const detail = 'unified-consent-overseas-transfer-detail';
type Titled = { readonly props: { readonly testID?: string } };
type HostMeasurement = (
  content: unknown,
  done: (x: number, y: number, width: number, height: number) => void,
) => void;
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(() => f.reset());
afterAll(() => f.end());

const row = () => screen.getByTestId(overseas).props.accessibilityState;
async function open(checked = true) {
  const view = await render(<SettingsPrivacyPolicyRoute />);
  await waitFor(() => expect(row()).toEqual({ checked, disabled: !checked }));
  return view;
}
const select = () =>
  unifiedConsentChoicesStore.choose({ overseasTransfer: true });
/** Unticks the row and confirms the withdrawal. */
async function withdraw() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(screen.getByTestId(overseas));
  const buttons = alert.mock.calls[0]?.[2] ?? [];
  alert.mockRestore();
  await act(async () => {
    buttons.find(button => button.style === 'destructive')?.onPress?.();
  });
}

test('one page shows the consent, the summary and both notices in full, in this order', async () => {
  await select();
  const view = await open();
  expect(screen.getByTestId('settings-privacy-policy-title')).toHaveTextContent(
    '개인정보 처리방침',
  );
  const tree = JSON.stringify(screen.toJSON());
  const at = [
    'settings-privacy-policy-title',
    overseas,
    detail,
    'unified-consent-caption',
    'settings-privacy-policy-summary',
    'settings-privacy-policy-document',
    'settings-privacy-external-transfer',
  ].map(id => tree.indexOf(`"testID":"${id}"`));
  expect(at.every(index => index > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  // The title of the page is followed by the row, without a header in between.
  expect(screen.getAllByRole('header')[1]).toHaveTextContent('AI 외부전송');
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(
    screen.queryByText(/통합 동의|처리방침 확인|전문 보기|내역 지우기/),
  ).toBeNull();
  await view.unmount();
});

test('the full view of the row scrolls to the overseas notice and moves VoiceOver there', async () => {
  await select();
  const view = await open();
  const heading: (string | undefined)[] = [];
  const content = {};
  const spies = [
    jest
      .spyOn(ScrollView.prototype, 'getInnerViewRef')
      .mockReturnValue(content as never),
    jest
      .spyOn(
        (Text as unknown as { prototype: { measureLayout: HostMeasurement } })
          .prototype,
        'measureLayout',
      )
      .mockImplementation(function (this: Titled, relative, done) {
        expect(relative).toBe(content);
        heading.push(this.props.testID);
        done(0, 4000, 300, 24);
      }),
    jest
      .spyOn(require('react-native'), 'findNodeHandle')
      .mockImplementation(host => (host as Titled).props.testID),
  ];
  const focus = jest
    .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
    .mockImplementation(() => {});
  const scrolled = jest.spyOn(ScrollView.prototype, 'scrollTo');
  await fireEvent.press(screen.getByTestId(detail));
  expect(heading).toEqual(['settings-privacy-external-transfer-title']);
  expect(scrolled).toHaveBeenCalledWith(
    expect.objectContaining({ animated: false }),
  );
  const { y } = scrolled.mock.calls[0]![0] as { readonly y: number };
  expect(y).toBeGreaterThan(3800);
  expect(y).toBeLessThanOrEqual(4000);
  expect(focus.mock.calls).toEqual([heading]);
  expect(screen.queryByTestId('privacy-notice-modal-overseas')).toBeNull();
  expect(row()).toEqual({ checked: true, disabled: false });
  for (const spy of [...spies, scrolled, focus]) spy.mockRestore();
  await view.unmount();
});

test('the model settings no longer show the management area', async () => {
  const view = await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      featureSections
      options={[await f.connect('anthropic-api')]}
      requirements={{ inputTypes: ['text'], toolCalling: true }}
      selectionStore={providerSelectionStore}
      onSelectionCommitted={jest.fn()}
    />,
  );
  await screen.findByTestId('feature-model-section-voice');
  expect(screen.queryByTestId('unified-consent-management')).toBeNull();
  expect(screen.queryByText('통합 동의')).toBeNull();
  await view.unmount();
});

test('unticking withdraws the consent given on a sheet, and nothing is sent afterwards', async () => {
  await agreeToMealPhotos(f);
  await writeMealRecordSharing(true);
  await f.addMeal('withdrawn');
  let view = await open();
  await f.sortDay();
  expect(f.requests).toHaveLength(1);

  await withdraw();
  await screen.findByTestId('inference-consent-cleared');
  expect(row()).toEqual({ checked: false, disabled: true });
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: false,
  });
  expect(await f.grants.read('conversation')).toBeNull();
  expect(await isMealRecordSharingOn()).toBe(false);
  await view.unmount();

  // The consent cannot be given back here.
  view = await open(false);
  await fireEvent.press(screen.getByTestId(overseas));
  expect(await unifiedConsentChoicesStore.read()).toEqual({
    overseasTransfer: false,
  });
  await f.sortDay();
  expect(await f.findMenu('withdrawn', 'manual')).toBe('consent_required');
  expect(f.requests).toHaveLength(1);
  await view.unmount();
});

test('a withdrawal that fails sends nothing and can be tried again', async () => {
  await agreeToMealPhotos(f);
  await f.addMeal('failed');
  const view = await open();
  jest.spyOn(f.grants, 'clear').mockRejectedValueOnce(new Error('disk full'));
  await withdraw();
  expect(
    await screen.findByTestId('inference-consent-failed'),
  ).toHaveTextContent(
    '동의를 철회하지 못했어요. 자동 재사용은 중단했어요. 다시 시도해 주세요.',
  );
  expect(row()).toEqual({ checked: true, disabled: false });
  await f.sortDay();
  expect(await f.findMenu('failed', 'manual')).toBe('consent_required');
  expect(f.requests).toEqual([]);

  await withdraw();
  await screen.findByTestId('inference-consent-cleared');
  expect(row()).toEqual({ checked: false, disabled: true });
  expect(await f.grants.read('conversation')).toBeNull();
  await view.unmount();
});

test('the screen cannot be left while consent is cleared', async () => {
  const leave = jest.mocked(useNavigationLeaveStateRegistration);
  await select();
  const view = await open();
  expect(leave).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: true, hasOngoingOperation: false }),
  );
  let finish!: () => void;
  jest.spyOn(f.grants, 'clear').mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  await withdraw();
  await waitFor(() => expect(finish).toBeDefined());
  expect(leave).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: false, hasOngoingOperation: true }),
  );
  await act(async () => finish());
  await screen.findByTestId('inference-consent-cleared');
  expect(leave).toHaveBeenLastCalledWith(
    expect.objectContaining({ canLeave: true, hasOngoingOperation: false }),
  );
  await view.unmount();
});
