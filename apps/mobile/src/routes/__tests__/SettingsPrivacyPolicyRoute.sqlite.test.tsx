import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  open,
  overseas,
  row,
  select,
  transfer,
  privacyPageStores,
} from '../testSupport/privacyPageStores';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, ScrollView, Text } from 'react-native';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';

const detail = 'unified-consent-overseas-transfer-detail';
const transferDetail = 'unified-consent-transfer-detail';
type Titled = { readonly props: { readonly testID?: string } };
type HostMeasurement = (
  content: unknown,
  done: (x: number, y: number, width: number, height: number) => void,
) => void;
const f = privacyPageStores();

test('one page shows both consents and both notices in full, in this order', async () => {
  await select();
  const view = await open();
  expect(screen.getByTestId('settings-privacy-policy-title')).toHaveTextContent(
    '개인정보 처리방침',
  );
  const tree = JSON.stringify(screen.toJSON());
  const at = [
    'settings-privacy-policy-title',
    transfer,
    transferDetail,
    overseas,
    detail,
    'unified-consent-caption',
    'settings-privacy-policy-document',
    'settings-privacy-external-transfer',
  ].map(id => tree.indexOf(`"testID":"${id}"`));
  expect(at.every(index => index > 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  // The policy follows the consents directly: no card, title or text stands in between.
  expect(screen.getAllByRole('header')[1]).toHaveTextContent(
    '오롯 개인정보 처리방침',
  );
  expect(screen.queryByTestId('settings-privacy-policy-summary')).toBeNull();
  expect(screen.queryByText(/AI 외부전송|한 번에 받아요/)).toBeNull();
  expect(
    screen
      .getByTestId('unified-consent-management')
      .parent!.children.map(child =>
        typeof child === 'string' ? child : child.props.testID,
      ),
  ).toEqual([
    'settings-privacy-policy-title',
    'unified-consent-management',
    'settings-privacy-policy-document',
    'settings-privacy-external-transfer',
  ]);
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  expect(
    screen.queryByText(/통합 동의|처리방침 확인|전문 보기|내역 지우기/),
  ).toBeNull();
  await view.unmount();
});

test.each([
  [detail, 'settings-privacy-external-transfer-title'],
  [transferDetail, 'privacy-section-ai-and-external-services-title'],
])(
  '%s scrolls to its own notice and moves VoiceOver there',
  async (button, title) => {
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
    await fireEvent.press(screen.getByTestId(button));
    expect(heading).toEqual([title]);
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
  },
);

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
