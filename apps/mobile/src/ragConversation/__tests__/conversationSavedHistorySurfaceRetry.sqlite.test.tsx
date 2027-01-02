import '../testSupport/hideConversationSavedRecaps';
import '../testSupport/mockSessionsContext';
import '../testSupport/mockDirectPhotoPorts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Text } from 'react-native';
import { ConversationReadOnlyRoute } from '../../aiFeatures/integration/ConversationReadOnlyRoute';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { t } from '../../i18n';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import { useConversationSessions } from '../ConversationSessionsContext';
import { immediateConversationChoices } from '../immediateConversationChoices';
import {
  overviewChoiceOptions,
  selectConversationChoice,
} from '../selectConversationChoice';
import {
  earlierConversationFixture,
  photoTransport,
} from '../testSupport/earlierConversationFixture';
import {
  attachPhoto,
  input,
  notSent,
  photoReply,
  pressSend,
  preview,
  type,
  typed,
} from '../testSupport/unsentMessageScreen';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);

async function fixture(home: boolean) {
  let failures = 0;
  let reads = 0;
  jest.mocked(ports.hasPicker).mockReturnValue(true);
  const f = await earlierConversationFixture(['a', 'b'], storage => {
    const display = conversationSavedHistoryDisplayOption(async () => storage);
    return {
      async readSavedHistoryDisplay(...page) {
        reads++;
        if (failures > 0) {
          failures--;
          throw new Error('Synthetic history display failure');
        }
        return display(...page);
      },
    };
  });
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  const view = await render(
    f.renderScreen(home ? <Text>Overview fixture</Text> : undefined),
  );
  await waitFor(() => {
    expect(f.session().restoring).toBe(false);
    expect(f.session().modelSelectionPending).toBeFalsy();
    expect(f.session().restoreFailed).toBe(false);
  });
  return {
    ...f,
    view,
    reads: () => reads,
    async failHistory(count: number) {
      failures = count;
      await act(async () =>
        f.store.refreshAfterSourceDeletion(
          'healthkit',
          new Set(['synthetic-record']),
        ),
      );
      await waitFor(() => expect(f.session().restoreFailed).toBe(true));
    },
    async close() {
      await view.unmount();
      f.close();
      jest.clearAllMocks();
    },
  };
}

test.each([false, true])(
  'photo Send recovers failed history before dispatch and preserves both inputs on refusal (Home: %s)',
  async home => {
    const f = await fixture(home);
    try {
      const start = photoTransport();
      await attachPhoto();
      await type();
      const before = f.reads();
      await f.failHistory(2);
      await pressSend();
      expect(await screen.findByText(notSent)).toBeTruthy();
      expect(f.reads()).toBe(before + 2);
      expect(input().props.value).toBe(typed);
      expect(preview()).toBeTruthy();
      expect(start).not.toHaveBeenCalled();
      expect(f.session().restoreFailed).toBe(true);
      await pressSend();
      await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(f.session().busy).toBe(false));
      expect(f.reads()).toBe(before + 3);
      expect(f.session().restoreFailed).toBe(false);
      expect(input().props.value).toBe('');
      expect(preview()).toBeNull();
      // Home's photo final belongs to the same retained transcript.
      if (home) await f.view.rerender(f.renderScreen());
      expect(await screen.findByText(photoReply)).toBeTruthy();
    } finally {
      await f.close();
    }
  },
);

test.each([false, true])(
  'the real retained quick-choice action retries before sending, never duplicates on refusal (Home: %s)',
  async home => {
    const f = await fixture(home);
    try {
      const before = f.reads();
      await f.failHistory(2);
      const current = () => true;
      const options = home ? overviewChoiceOptions : undefined;
      const choose = immediateConversationChoices(
        f.store,
        f.activeId(),
        {
          possibilities: () => {
            selectConversationChoice(
              f.store,
              'possibilities',
              current,
              options,
            );
          },
        },
        f.send,
        undefined,
        current,
        undefined,
        options,
      )!.possibilities!;
      await act(async () => choose());
      await waitFor(() => expect(f.session().error).toBe(notSent));
      expect(f.reads()).toBe(before + 2);
      expect(f.send).not.toHaveBeenCalled();
      await act(async () => choose());
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(f.session().busy).toBe(false));
      expect(f.reads()).toBe(before + 3);
      expect(f.session().restoreFailed).toBe(false);
      expect(f.send).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  },
);

test('Home has no separate recovery control; the read-only transcript shows the existing text and Retry', async () => {
  const f = await fixture(true);
  try {
    const before = f.reads();
    await f.failHistory(1);
    const retry = t('ragConversation.history.retryRestore');
    expect(screen.queryByText(retry)).toBeNull();
    await f.view.rerender(
      <ConversationReadOnlyRoute
        navigationRouteKey="test-history"
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        isEntryCurrent={() => true}
        ownsConversationPresentation={() => true}
        services={{} as AiFeatureServices}
      />,
    );
    expect(
      screen.getByText(t('ragConversation.history.restoreFailed')),
    ).toBeVisible();
    await fireEvent.press(screen.getByText(retry));
    await waitFor(() => expect(f.session().restoreFailed).toBe(false));
    expect(f.reads()).toBe(before + 2);
    expect(screen.queryByText(retry)).toBeNull();
    expect(f.send).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test.each([false, true])(
  'text-only Send retains its draft on refusal and then sends once (Home: %s)',
  async home => {
    const f = await fixture(home);
    try {
      const before = f.reads();
      await type();
      await f.failHistory(2);
      await pressSend();
      expect(await screen.findByText(notSent)).toBeTruthy();
      expect(input().props.value).toBe(typed);
      expect(f.reads()).toBe(before + 2);
      expect(f.send).not.toHaveBeenCalled();
      await pressSend();
      await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(f.session().busy).toBe(false));
      expect(input().props.value).toBe('');
      expect(f.reads()).toBe(before + 3);
      expect(f.session().restoreFailed).toBe(false);
      expect(f.send).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  },
);
