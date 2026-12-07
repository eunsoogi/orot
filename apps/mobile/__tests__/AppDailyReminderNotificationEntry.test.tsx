import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { t } from '../src/i18n';
import {
  expectSummaryOnce,
  hostReminderEntry,
  savedAnswer,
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

test.each<Entry>(['cold', 'warm', 'foreground'])(
  'a %s reminder retries a failed first History read once and runs the summary once',
  async entry => {
    const host = await hostReminderEntry(entry, { failedDisplayReads: 1 });
    try {
      await host.enter();
      // No manual Retry: the held tap retries the shown History itself.
      await expectSummaryOnce(host);
      expect(host.displayReads()).toBe(2);
    } finally {
      await host.finish();
    }
  },
);

test('a reminder keeps the failure and its Retry when the automatic retry also fails', async () => {
  const host = await hostReminderEntry('cold', { failedDisplayReads: 2 });
  try {
    await waitFor(() => expect(host.displayReads()).toBe(2), {
      timeout: 90_000,
    });
    // One automatic retry only; the failure and its Retry stay visible.
    await screen.findAllByText(t('ragConversation.history.restoreFailed'));
    await act(() => new Promise(resolve => setTimeout(resolve, 5_000)));
    expect(host.displayReads()).toBe(2);
    expect(host.send).not.toHaveBeenCalled();
    expect(host.bridge.acknowledge).not.toHaveBeenCalled();
    // The user's own Retry still resumes the held tap exactly once.
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    await fireEvent.press(
      await screen.findByText(t('ragConversation.history.retryRestore')),
    );
    await expectSummaryOnce(host);
    expect(host.displayReads()).toBe(3);
  } finally {
    await host.finish();
  }
});

test.each([0, 1])(
  'a cold reminder keeps the saved Conversation text after %i failed reads',
  async failedDisplayReads => {
    const host = await hostReminderEntry('cold', {
      failedDisplayReads,
      savedDisplayTurn: true,
    });
    try {
      await expectSummaryOnce(host);
      // The summary joined the saved Conversation, whose text is still shown.
      expect(host.lookups.at(-1)).toBe(host.savedId);
      await fireEvent.press(
        screen.getByTestId('conversation-composer-history'),
      );
      expect(await screen.findByText(savedAnswer)).toBeTruthy();
    } finally {
      await host.finish();
    }
  },
);

test('a later same-date delivery with another ID does not request the summary again', async () => {
  const host = await hostReminderEntry('cold');
  try {
    await expectSummaryOnce(host);
    const acks = host.bridge.acknowledge.mock.calls.length;
    // The OS delivers the same day's reminder again under a newer ID.
    const later = {
      ...host.bridge.tap,
      deliveryTimestamp: String((Date.now() - 1_000) / 1000),
    };
    await act(async () => {
      host.bridge.inbox.push(later);
      DeviceEventEmitter.emit('appointmentReminderOpened');
    });
    await waitFor(() =>
      expect(host.bridge.acknowledge.mock.calls.length).toBe(acks + 1),
    );
    await act(() => new Promise(resolve => setTimeout(resolve, 2_000)));
    expect(host.send).toHaveBeenCalledTimes(1);
  } finally {
    await host.finish();
  }
});
