import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  readSavedMealRecordSettings,
  type SavedMealRecordSettings,
} from '../../agent/execution/savedMealRecordSettings';
import { t } from '../../i18n';
import { SettingsDietRecordSharingSection } from '../SettingsDietRecordSharingSection';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../agent/execution/savedMealRecordSettings', () => ({
  readSavedMealRecordSettings: jest.fn(),
  subscribeSavedMealRecordSettings: () => () => undefined,
}));

const id = 'settings-diet-record-sharing';
const isCurrent = () => true;
const show = async (value: SavedMealRecordSettings | null) => {
  jest.mocked(readSavedMealRecordSettings).mockResolvedValue(value);
  await render(<SettingsDietRecordSharingSection />);
};

test('one row with a short title, its full information and a plain switch', async () => {
  const write = jest.fn(async () => {});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await show({ kind: 'switch', on: false, isCurrent, write });
  expect(screen.getByTestId(`${id}-title`)).toHaveTextContent('식단 기록 공유');
  await fireEvent.press(screen.getByTestId(`${id}-info`));
  expect(alert).toHaveBeenCalledWith(
    '식단 기록 공유',
    t('modelSettings.consentMealRecords'),
  );
  alert.mockRestore();

  const toggle = await screen.findByTestId(`${id}-toggle`);
  expect(toggle).toHaveProp('value', false);
  for (const next of [true, false]) {
    await fireEvent(screen.getByTestId(`${id}-toggle`), 'valueChange', next);
    expect(write).toHaveBeenLastCalledWith(next);
    expect(screen.getByTestId(`${id}-toggle`)).toHaveProp('value', next);
  }
  expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
});

test('a change that could not be saved keeps the shown value and says so', async () => {
  const write = jest.fn(async () => {
    throw new Error('Synthetic disk full');
  });
  await show({ kind: 'switch', on: false, isCurrent, write });
  await fireEvent(
    await screen.findByTestId(`${id}-toggle`),
    'valueChange',
    true,
  );
  expect(
    await screen.findByText(t('settings.dietRecordSharing.saveFailed')),
  ).toBeTruthy();
  expect(screen.getByTestId(`${id}-toggle`)).toHaveProp('value', false);
});

test.each([
  [
    'needs-consent',
    false,
    '모델 설정에서 대화 모델을 선택해 저장하고 동의하면 식단 기록 공유를 켤 수 있어요.',
  ],
  ['no-transfer', true, '기기 안에서만 기록을 사용해요.'],
] as const)(
  '%s shows a switch that cannot be changed',
  async (kind, on, text) => {
    await show({ kind, isCurrent });
    const toggle = await screen.findByTestId(`${id}-toggle`);
    expect(toggle).toHaveProp('value', on);
    expect(toggle).toBeDisabled();
    expect(screen.queryByText(text)).toBeNull();
    expect(screen.queryByTestId(`${id}-status`)).toBeNull();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await fireEvent.press(screen.getByTestId(`${id}-info`));
      expect(alert).toHaveBeenCalledWith(
        '식단 기록 공유',
        kind === 'needs-consent'
          ? [t('modelSettings.consentMealRecords'), text].join('\n\n')
          : text,
      );
    } finally {
      alert.mockRestore();
    }
  },
);

test('an unknown state never appears as off and cannot be changed', async () => {
  await show(null);
  expect(screen.getByTestId(`${id}-info`)).toBeVisible();
  expect(screen.queryByTestId(`${id}-toggle`)).toBeNull();
  const neutral = screen.getByTestId(`${id}-unavailable-toggle`);
  expect(neutral).toBeDisabled();
  expect(neutral.props.accessibilityState.checked).toBeUndefined();
  // VoiceOver reads why there is no value.
  expect(neutral).toHaveProp(
    'accessibilityLabel',
    '식단 기록 공유, 지금은 공유 상태를 확인할 수 없어요.',
  );
});
