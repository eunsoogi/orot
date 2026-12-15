import '../testSupport/activeMemorySettings';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { SettingsAutomaticMemorySection } from '../SettingsAutomaticMemorySection';
import { SettingsDailyReportMemorySection } from '../SettingsDailyReportMemorySection';
import { readDailyMemorySettingsPresentation } from '../readDailyMemorySettingsPresentation';
import { readMemorySettingsPort } from '../memorySettingsReadPort';

jest.mock('../memorySettingsReadPort', () => ({
  readMemorySettingsPort: jest.fn(),
}));
jest.mock('../readDailyMemorySettingsPresentation', () => ({
  ...jest.requireActual('../readDailyMemorySettingsPresentation'),
  readDailyMemorySettingsPresentation: jest.fn(() => new Promise(() => {})),
}));

const ownership = { isCurrent: () => true, subscribe: () => () => {} };
const port = jest.mocked(readMemorySettingsPort);

function expectNeutralControl(id: string, checking: string) {
  expect(screen.queryByTestId(`${id}-toggle`)).toBeNull();
  const control = screen.getByTestId(`${id}-recover`);
  expect(control).toBeDisabled();
  expect(control.props.accessibilityValue?.text).toBeUndefined();
  expect(control.props.accessibilityRole).toBe('button');
  expect(control.props.accessibilityState?.checked).toBeUndefined();
  expect(control.props.accessibilityLabel).toContain(checking);
  expect(screen.getByTestId(`${id}-status`)).toHaveTextContent(checking);
  return control;
}

test.each([
  [
    'settings-automatic-memory',
    'settings.automaticMemory',
    false,
    false,
    undefined,
  ],
  ['settings-routine-memory', 'settings.routineMemory', true, false, undefined],
  [
    'settings-authored-note-memory',
    'settings.authoredNoteMemory',
    false,
    true,
    undefined,
  ],
  [
    'settings-visit-questions-link-memory',
    'settings.visitQuestionsLinkMemory',
    false,
    false,
    'visit-questions-link',
  ],
] as const)(
  '%s keeps one disabled neutral switch-position control during a pending first read',
  async (id, key, routine, general, scope) => {
    const enable = jest.fn(async () => true);
    const revoke = jest.fn(async () => true);
    const read = jest.fn(() => new Promise<never>(() => {}));
    port.mockReturnValue({
      openOwner: jest.fn(async () => ({ enable, revoke })),
      readSettings: read,
    } as unknown as ReturnType<typeof readMemorySettingsPort>);
    await render(
      <SettingsAutomaticMemorySection
        ownership={ownership}
        routine={routine}
        general={general}
        scope={scope}
      />,
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId(`${id}-info`)).toBeOnTheScreen();
    const control = expectNeutralControl(id, t(`${key}.checking`));
    await fireEvent.press(control);
    expect(read).toHaveBeenCalledTimes(1);
    expect(enable).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  },
);

test('Daily report-link retention keeps one disabled neutral control during first read', async () => {
  const id = 'settings-daily-report-memory';
  await render(<SettingsDailyReportMemorySection ownership={ownership} />);
  expect(readDailyMemorySettingsPresentation).toHaveBeenCalledTimes(1);
  const control = expectNeutralControl(
    id,
    t('settings.automaticMemory.checking'),
  );
  await fireEvent.press(control);
  expect(readDailyMemorySettingsPresentation).toHaveBeenCalledTimes(1);
});

test('Daily report-link retention without ownership states that it cannot be checked', async () => {
  jest.mocked(readDailyMemorySettingsPresentation).mockClear();
  const id = 'settings-daily-report-memory';
  await render(<SettingsDailyReportMemorySection />);
  const unavailable = t('settings.automaticMemory.unavailable');
  const control = expectNeutralControl(id, unavailable);
  expect(control.props.accessibilityLabel).toBe(
    `${t('settings.dailyReportMemory.title')}, ${unavailable}`,
  );
  await fireEvent.press(control);
  expect(readDailyMemorySettingsPresentation).not.toHaveBeenCalled();
});
