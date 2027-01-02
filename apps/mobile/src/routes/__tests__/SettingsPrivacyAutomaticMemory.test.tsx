import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/activeMemorySettings';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { getGenericPassword } from 'react-native-keychain';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { t } from '../../i18n';
import {
  createOrdinaryConversationMemoryEnrollmentStore,
  setupMemoryEnrollments,
  type LocalConversationMemoryScope,
} from '../../storage/ordinaryConversationMemoryEnrollment';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { SettingsMemoryRoute } from '../SettingsMemoryRoute';

const id = 'settings-automatic-memory';
const ownership = { isCurrent: () => true, subscribe: () => () => {} };
let f: ReturnType<typeof openSqliteTestDatabase>;

beforeEach(() => {
  f = openSqliteTestDatabase(':memory:');
  jest.mocked(getGenericPassword).mockResolvedValue(false);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
});
afterEach(() => f.close());

const openSettings = () =>
  render(<SettingsMemoryRoute ownership={ownership} />);
const waitForSwitch = (value: boolean) =>
  waitFor(() =>
    expect(screen.getByTestId(`${id}-toggle`)).toHaveProp('value', value),
  );
const turn = (value: boolean) =>
  fireEvent(screen.getByTestId(`${id}-toggle`), 'valueChange', value);

test('one switch keeps memories by itself: it starts on, and stays as the person leaves it', async () => {
  const first = await openSettings();
  await waitForSwitch(true);
  // Only the switch for links to visit questions is beside it.
  expect(screen.getAllByRole('switch')).toHaveLength(2);
  await turn(false);
  await waitForSwitch(false);
  await first.unmount();

  const second = await openSettings();
  await waitForSwitch(false);
  await turn(true);
  await waitForSwitch(true);
  await second.unmount();

  await openSettings();
  await waitForSwitch(true);
});

test.each<LocalConversationMemoryScope>([
  'reply-preferences',
  'authored-routine',
  'authored-note',
])(
  'the switch starts off for a person who turned "%s" off, and can be turned on',
  async scope => {
    await setupMemoryEnrollments(f.database);
    const earlier = createOrdinaryConversationMemoryEnrollmentStore(
      f.database,
      scope,
    );
    await earlier.replace(await earlier.read(), null, () => true);
    await openSettings();
    await waitForSwitch(false);
    await turn(true);
    await waitForSwitch(true);
  },
);

test('the information says what is kept, what is not and when it is sent', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await openSettings();
    await waitForSwitch(true);
    await fireEvent.press(screen.getByTestId(`${id}-info`));
    expect(alert).toHaveBeenCalledWith(
      t('settings.automaticMemory.title'),
      [
        t('settings.automaticMemory.description'),
        t('settings.automaticMemory.retention'),
      ].join('\n\n'),
    );
  } finally {
    alert.mockRestore();
  }
});

test('a database that cannot be read shows neither on nor off', async () => {
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockRejectedValue(new Error('Synthetic unreadable database'));
  await openSettings();
  expect(await screen.findByTestId(`${id}-status`)).toHaveTextContent(
    t('settings.automaticMemory.unavailable'),
  );
  expect(screen.queryByTestId(`${id}-toggle`)).toBeNull();
});
