import { fireEvent, render, screen } from '@testing-library/react-native';
import { readSavedMealRecordSettings } from '../../agent/execution/savedMealRecordSettings';
import { SettingsDietRecordSharingSection } from '../SettingsDietRecordSharingSection';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../agent/execution/useSettingsDisclosure', () => ({
  useSettingsDisclosure: () => ({
    confirmDisclosure: jest.fn(),
    disclosureSheet: null,
  }),
}));
jest.mock('../../agent/execution/savedMealRecordSettings', () => ({
  readSavedMealRecordSettings: jest.fn(),
  subscribeSavedMealRecordSettings: () => () => undefined,
}));

function saved(searchFault: boolean) {
  const write = jest.fn(async () => true);
  jest.mocked(readSavedMealRecordSettings).mockResolvedValue({
    enabled: false,
    partial: true,
    searchFault,
    selected: { providerId: 'anthropic-api', modelId: 'synthetic' },
    recipient: 'Anthropic API',
    isCurrent: () => true,
    subscribe: undefined,
    canChange: next => !searchFault && !next,
    write,
  });
  return write;
}

test('a partial receipt shows scope status and only an explicit Off action', async () => {
  const write = saved(false);
  await render(<SettingsDietRecordSharingSection />);
  expect(
    await screen.findByTestId('diet-record-sharing-partial'),
  ).toBeVisible();
  expect(screen.queryByTestId('settings-consent-mealRecords')).toBeNull();
  expect(write).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('diet-record-sharing-partial-off'));
  expect(write).toHaveBeenCalledWith(false, expect.any(Function));
});

test('an unreadable neighboring grant offers Privacy navigation without changing any consent', async () => {
  const write = saved(true);
  const open = jest.fn();
  await render(<SettingsDietRecordSharingSection onOpenPrivacyPolicy={open} />);
  const link = await screen.findByTestId('diet-record-sharing-open-privacy');
  expect(screen.getByRole('alert')).toHaveTextContent(
    /기존 전송 동의를 직접 철회/u,
  );
  expect(screen.queryByTestId('settings-consent-mealRecords')).toBeNull();
  expect(screen.queryByTestId('diet-record-sharing-partial-off')).toBeNull();
  expect(open).not.toHaveBeenCalled();
  await fireEvent.press(link);
  expect(open).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
});
