import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../src/i18n';
import {
  expectSummaryOnce,
  hostReminderEntry,
  type Entry,
} from '../test-support/dailyReminderAppEntryHost';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(async () => true),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.setTimeout(240_000);

/* A Daily Summary reminder tap, from a terminated, backgrounded or open app,
 * runs the original summary exactly once in the original Conversation. A
 * synthetic archive and a counting request double replace any model. */

test.each<Entry>(['cold', 'warm', 'foreground'])(
  'a %s Daily Summary reminder tap runs the summary exactly once for a new user',
  async entry => {
    const host = await hostReminderEntry(entry);
    try {
      await host.enter();
      await expectSummaryOnce(host);
      // A repeated tap of the same notification is acknowledged, not rerun.
      const acks = host.bridge.acknowledge.mock.calls.length;
      await host.emitTap();
      await waitFor(() =>
        expect(host.bridge.acknowledge.mock.calls.length).toBe(acks + 1),
      );
      expect(host.send).toHaveBeenCalledTimes(1);
    } finally {
      await host.finish();
    }
  },
);

test.each<Entry>(['cold', 'warm', 'foreground'])(
  'a duplicated %s delivery of one reminder runs the summary once',
  async entry => {
    const host = await hostReminderEntry(entry, { duplicateDelivery: true });
    try {
      await host.enter();
      await expectSummaryOnce(host);
      await waitFor(() =>
        expect(host.bridge.acknowledge).toHaveBeenCalledTimes(2),
      );
      expect(host.bridge.inbox).toEqual([]);
      expect(host.send).toHaveBeenCalledTimes(1);
    } finally {
      await host.finish();
    }
  },
);

test('a cold reminder tap keeps the saved Conversation and runs the summary once', async () => {
  const host = await hostReminderEntry('cold', { savedHistory: true });
  try {
    await expectSummaryOnce(host);
    // The saved Conversation was restored, never replaced by another one.
    expect(
      new Set(host.restoreSessionPage.mock.calls.map(([id]) => id)),
    ).toEqual(new Set([host.lookups.at(-1)]));
  } finally {
    await host.finish();
  }
});

test('a transient history read failure recovers through Retry and runs the summary once', async () => {
  const host = await hostReminderEntry('cold', {
    savedHistory: true,
    failFirstHistoryRead: true,
  });
  try {
    await waitFor(
      () => expect(host.restoreSessionPage).toHaveBeenCalledTimes(1),
      { timeout: 90_000 },
    );
    // The held tap waits for usable history; nothing ran yet.
    expect(host.send).not.toHaveBeenCalled();
    expect(host.bridge.acknowledge).not.toHaveBeenCalled();
    // The user retries from the conversation history.
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    const retry = await screen.findByText(
      t('ragConversation.history.retryRestore'),
    );
    expect(host.send).not.toHaveBeenCalled();
    await fireEvent.press(retry);
    await waitFor(() =>
      expect(host.restoreSessionPage).toHaveBeenCalledTimes(2),
    );
    // Usable history resumes the held tap, which returns to the root itself.
    await expectSummaryOnce(host);
    expect(
      screen.queryByTestId('conversation-read-only-transcript'),
    ).toBeNull();
    expect(
      new Set(host.restoreSessionPage.mock.calls.map(([id]) => id)),
    ).toEqual(new Set([host.lookups.at(-1)]));
  } finally {
    await host.finish();
  }
});
