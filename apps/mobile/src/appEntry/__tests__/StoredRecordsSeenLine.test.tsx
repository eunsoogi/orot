import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { t } from '../../i18n';
import { readStoredRecordsSeenDate } from '../../storage/storedRecordsSeenDate';
import { StartupStoredDataRecoveryScreen } from '../StartupStoredDataRecoveryScreen';

jest.mock('../../storage/storedRecordsSeenDate', () => ({
  readStoredRecordsSeenDate: jest.fn(),
}));
jest.mock(
  '../../layout/SafeAreaLayout',
  () => (p: { children: never }) => p.children,
);
const mockSeenDate = jest.mocked(readStoredRecordsSeenDate);
beforeEach(() => mockSeenDate.mockReset());

const lastSeenLine =
  '이 iPhone에 기록이 있는 것을 마지막으로 확인한 날은 2026년 12월 7일이에요. 이날 이후에 만든 백업은 기록이 사라진 뒤의 것일 수 있어요.';
/** Every text on the screen, in the order VoiceOver reads it. */
const shownTexts = () =>
  screen.getAllByText(/[^]/u).map(node => String(node.props.children));

test.each([
  ['file-missing', 'storageRecovery.check.body'],
  ['key-missing', 'storageRecovery.keyMissing.sameDevice.body'],
  ['partial', 'storageRecovery.check.body'],
] as const)(
  'a %s store says right after its backup guidance on which day records were last seen',
  async (reason, guidance) => {
    mockSeenDate.mockResolvedValue(new Date(2026, 11, 7));
    await render(
      <StartupStoredDataRecoveryScreen
        reason={reason}
        code="c"
        onCheckAgain={jest.fn()}
      />,
    );
    const line = await screen.findByText(lastSeenLine);
    const texts = shownTexts();
    expect(texts[texts.indexOf(t(guidance)) + 1]).toBe(lastSeenLine);
    // Plain text that wraps and scales like the paragraph above it.
    const body = screen.getByText(t(guidance));
    expect(line.props.numberOfLines).toBeUndefined();
    expect(line.props.allowFontScaling).toBe(body.props.allowFontScaling);
    expect(line.props.maxFontSizeMultiplier).toBe(
      body.props.maxFontSizeMultiplier,
    );
    expect(line.props.accessibilityRole).toBe(body.props.accessibilityRole);
    expect(line.props.style).toEqual(body.props.style);
    // It adds no choice: only a missing file with a handler may start fresh.
    expect(screen.queryByTestId('startup-stored-data-start')).toBeNull();
  },
);

test.each([
  ['no usable date', async () => undefined],
  ['an unreadable date', async () => Promise.reject(new Error('locked'))],
])('%s leaves the step as it was, without an empty line', async (_, seen) => {
  mockSeenDate.mockImplementation(seen);
  await render(
    <StartupStoredDataRecoveryScreen
      reason="file-missing"
      code="c"
      onCheckAgain={jest.fn()}
    />,
  );
  await act(async () => {});
  expect(mockSeenDate).toHaveBeenCalledTimes(1);
  const texts = shownTexts();
  expect(texts[texts.indexOf(t('storageRecovery.check.body')) + 1]).toBe(
    t('storageRecovery.restore.title'),
  );
  expect(screen.queryByText(/마지막으로 확인한 날/u)).toBeNull();
});

test('a failed fresh start and app state changes keep the line without reading again', async () => {
  mockSeenDate.mockResolvedValue(new Date(2026, 11, 7));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const observers = jest.spyOn(AppState, 'addEventListener');
  await render(
    <StartupStoredDataRecoveryScreen
      reason="file-missing"
      code="c"
      onCheckAgain={jest.fn()}
      onStartFresh={async () => Promise.reject(new Error('file appeared'))}
    />,
  );
  await screen.findByText(lastSeenLine);
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-start'));
  });
  // Asked only, or cancelled: nothing ran.
  expect(screen.getByText(lastSeenLine)).toBeTruthy();
  await act(async () => {
    alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
  });
  expect(screen.getByText(t('storageRecovery.startFreshFailed'))).toBeTruthy();
  expect(screen.getByText(lastSeenLine)).toBeTruthy();
  for (const phase of ['inactive', 'background', 'active'] as const)
    await act(async () => {
      for (const [event, listener] of observers.mock.calls)
        if (event === 'change') listener(phase);
    });
  expect(screen.getByText(lastSeenLine)).toBeTruthy();
  expect(mockSeenDate).toHaveBeenCalledTimes(1);
});
