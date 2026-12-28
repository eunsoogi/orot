import '../../../layout/testSupport/ordinaryTextSize';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  AccessibilityInfo,
  AppState,
  StyleSheet,
  type AppStateStatus,
} from 'react-native';
import { t } from '../../../i18n';
import { modalGeometry } from '../../../layout/testSupport/modalWindowGeometry';
import InferenceDisclosureSheet from '../InferenceDisclosureSheet';
import { openDisclosureRows } from '../testSupport/openDisclosureRows';
import { tallestConsent } from '../testSupport/tallestConsent';

let mockRight = 0;
jest.mock('react-native-safe-area-context', () => ({
  ...require('../../../../test-support/safeAreaMock').framedSafeAreaMock(
    { width: 466, height: 678 },
    () => ({ top: 0, right: mockRight, left: 0, bottom: 34 }),
    true,
  ),
  SafeAreaInsetsContext: require('react').createContext(null),
}));

const id = (part: string) => `inference-disclosure-${part}`;
const layout = (part: string, height: number, width = 350) =>
  fireEvent(screen.getByTestId(id(part)), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height } },
  });
const press = (part: string) => fireEvent.press(screen.getByTestId(id(part)));
const scroll = () => screen.queryByTestId(id('content'));

async function show(onDecision = jest.fn()) {
  await render(
    <InferenceDisclosureSheet
      summary={tallestConsent(true)}
      onDecision={onDecision}
    />,
  );
  await layout('sheet', 678, 466);
  await layout('footer', 48);
  await layout('body', 566);
  return onDecision;
}

beforeEach(() => {
  mockRight = 0;
});

test('without a tap the page names the recipient, model, groups and withdrawal', async () => {
  await show();
  expect(screen.getByTestId(id('recipient'))).toHaveTextContent(
    'Google Cloud API',
  );
  expect(screen.getByText('gemini-4-hydrogen')).toBeTruthy();
  const rows = screen
    .getAllByRole('button')
    .filter(row => row.props.accessibilityState?.expanded !== undefined);
  expect(rows.map(row => row.props.accessibilityLabel.split(', ')[0])).toEqual([
    '대화와 기록',
    '식단 기록',
    '사진',
    '파일',
    '검색',
    '캘린더',
    '주의',
    '계속 적용돼요. 모델 설정에서 철회할 수 있어요.',
  ]);
  expect(rows.every(row => !row.props.accessibilityState.expanded)).toBe(true);
  expect(
    screen.getByText('무료 등급 키로 보낸 내용은 Google이 읽고 쓸 수 있어요.'),
  ).toBeTruthy();
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
  // VoiceOver reaches the two decisions after the rows, in the order they stand.
  expect(
    screen
      .getAllByRole('button')
      .slice(-2)
      .map(button => button.props.testID),
  ).toEqual([id('cancel'), id('allow')]);
});

test('opened rows show every full text word for word', async () => {
  await show();
  await openDisclosureRows();
  const names = { recipient: 'Google Cloud API', model: 'Gemini 4 Hydrogen' };
  const scope = within(screen.getByTestId(id('scope')));
  const texts = [
    t('modelSettings.consentConversationData'),
    t('modelSettings.consentDailySummaryData', names),
    t('modelSettings.consentMealRecordsBesidePhotos'),
    t('modelSettings.consentAnalysisPhotos', names),
    t('ragConversation.photo.imageSettingsConsent', names),
    t('modelSettings.consentMealMenuPhotos', names),
    t('modelSettings.consentDayPhotos', names),
    t('ragConversation.file.settingsConsentTextDisclosure', names),
    t('modelSettings.consentJointWeb', names),
    t('modelSettings.consentJointMedical'),
    t('modelSettings.consentJointCalendar', {
      recipient: 'OpenAI API',
      model: 'gpt-6-luna',
    }),
  ];
  expect(
    scope
      .getAllByTestId(id('paragraph'))
      .map(paragraph => paragraph.props.children),
  ).toEqual(texts);
  expect(screen.getByText(t('apiKeyProvider.selectionFreeTier'))).toBeTruthy();
  expect(screen.getByText(t('modelSettings.consentContinuing'))).toBeTruthy();
});

test('an opened row that no longer fits scrolls to the outer edge and keeps focus and state', async () => {
  mockRight = 84;
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => undefined);
  await show();
  expect(scroll()).toBeNull();
  await press('group-photos');
  await layout('body', 1400);
  expect(screen.getByTestId('safe-area-root').props.accessibilityHint).toBe(
    'top,left',
  );
  expect(scroll()?.props.automaticallyAdjustsScrollIndicatorInsets).toBe(false);
  expect(scroll()?.props.scrollIndicatorInsets).toMatchObject({ right: 0 });
  expect(
    StyleSheet.flatten(scroll()?.props.contentContainerStyle),
  ).toMatchObject({ paddingRight: 84 });
  const content = within(scroll()!);
  expect(content.getByTestId(id('allow'))).toBeTruthy();
  expect(content.getByTestId(id('cancel'))).toBeTruthy();
  expect(
    screen.getByTestId(id('group-photos')).props.accessibilityState.expanded,
  ).toBe(true);
  expect(focus).toHaveBeenCalledTimes(1);
  // Closing the row ends the scrolling again.
  await press('group-photos');
  await layout('body', 566);
  expect(scroll()).toBeNull();
  focus.mockRestore();
});

test('leaving, locking and returning keep the open rows', async () => {
  const listeners: ((state: AppStateStatus) => void)[] = [];
  const spy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void);
      return { remove: jest.fn() } as never;
    });
  await show();
  await press('group-files');
  const before = JSON.stringify(screen.toJSON());
  for (const state of ['inactive', 'background', 'active'] as const)
    await act(async () => listeners.forEach(listener => listener(state)));
  expect(JSON.stringify(screen.toJSON())).toBe(before);
  spy.mockRestore();
});

test('cancel, the VoiceOver escape and the system dismissal each deny once', async () => {
  const decide = await show();
  await press('cancel');
  await fireEvent(screen.getByTestId(id('sheet')), 'accessibilityEscape');
  await fireEvent(screen.getByTestId(id('modal')), 'requestClose');
  expect(decide.mock.calls).toEqual([[false], [false], [false]]);
});

test('the close button of the measured rail denies and leaves the lane free', async () => {
  const decide = await show();
  expect(screen.queryByTestId(id('close'))).toBeNull();
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent: modalGeometry('right') },
  );
  await fireEvent.press(screen.getByLabelText('현재 화면 닫기'));
  expect(decide.mock.calls).toEqual([[false]]);
});
