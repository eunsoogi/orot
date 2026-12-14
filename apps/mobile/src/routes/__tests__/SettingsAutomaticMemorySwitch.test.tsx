import '../testSupport/activeMemorySettings';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SettingsAutomaticMemorySection } from '../SettingsAutomaticMemorySection';
import { readMemorySettingsPort } from '../memorySettingsReadPort';

jest.mock('../memorySettingsReadPort', () => ({
  readMemorySettingsPort: jest.fn(),
}));

const ownership = { isCurrent: () => true, subscribe: () => () => {} };
const port = jest.mocked(readMemorySettingsPort);

function mockPreference(value: 'unavailable' | 'on' | 'off') {
  const enable = jest.fn(async () => true);
  const revoke = jest.fn(async () => true);
  const owner = { enable, revoke };
  const read = jest.fn(async () => value);
  port.mockReturnValue({
    openOwner: jest.fn(async () => owner),
    readSettings: read,
  } as unknown as ReturnType<typeof readMemorySettingsPort>);
  return { enable, revoke, read };
}

test.each([
  ['settings-automatic-memory', false, false, undefined],
  ['settings-routine-memory', true, false, undefined],
  ['settings-authored-note-memory', false, true, undefined],
  [
    'settings-visit-questions-link-memory',
    false,
    false,
    'visit-questions-link',
  ],
] as const)(
  '%s never announces unknown as Off or offers a secondary action',
  async (id, routine, general, scope) => {
    const { enable, revoke, read } = mockPreference('unavailable');
    await render(
      <SettingsAutomaticMemorySection
        ownership={ownership}
        routine={routine}
        general={general}
        scope={scope}
      />,
    );

    expect(await screen.findByTestId(`${id}-status`)).toHaveProp(
      'accessibilityRole',
      'alert',
    );
    expect(screen.getByTestId(`${id}-info`)).toBeOnTheScreen();
    expect(screen.queryByTestId(`${id}-toggle`)).toBeNull();
    expect(screen.queryByTestId(`${id}-disable`)).toBeNull();
    expect(screen.queryByTestId(`${id}-retry`)).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    expect(enable).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  },
);

test('a known On setting remains actionable after an unconfirmed revoke', async () => {
  const { enable, revoke, read } = mockPreference('on');
  revoke.mockResolvedValueOnce(false);
  read.mockResolvedValueOnce('on');
  read.mockResolvedValueOnce('unavailable');
  read.mockResolvedValueOnce('off');
  await render(<SettingsAutomaticMemorySection ownership={ownership} />);

  const id = 'settings-automatic-memory';
  const toggle = () => screen.getByTestId(`${id}-toggle`);
  expect(await screen.findByTestId(`${id}-toggle`)).toHaveProp('value', true);
  await fireEvent(toggle(), 'valueChange', false);
  expect(toggle()).toHaveProp('value', true);
  expect(toggle()).toHaveProp('disabled', false);
  expect(screen.getByTestId(`${id}-status`)).toHaveProp(
    'accessibilityRole',
    'alert',
  );
  expect(screen.queryByTestId(`${id}-disable`)).toBeNull();
  await fireEvent(toggle(), 'valueChange', false);
  expect(toggle()).toHaveProp('value', false);
  expect(screen.queryByTestId(`${id}-status`)).toBeNull();
  expect(revoke).toHaveBeenCalledTimes(2);
  expect(enable).not.toHaveBeenCalled();
});
