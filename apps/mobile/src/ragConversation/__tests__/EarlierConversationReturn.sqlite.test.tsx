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
import { t } from '../../i18n';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';
import { useConversationSessions } from '../ConversationSessionsContext';
import {
  earlierConversationFixture,
  type EarlierConversationEntry,
} from '../testSupport/earlierConversationFixture';

jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

/** Leaving, returning and unlocking reach the screen only as the loss and
 * regain of its foreground authority; the route keeps owning its draft. */
async function leaveAndReturn(
  f: Awaited<ReturnType<typeof earlierConversationFixture>>,
) {
  for (const foreground of [false, true]) {
    f.setForeground(foreground);
    await act(async () => {
      await screen.rerender(f.renderScreen());
    });
  }
}

test.each<EarlierConversationEntry>(['reply', 'daily-reminder'])(
  'a return to the app keeps the earlier conversation opened from a %s and sends nothing',
  async entry => {
    const f = await earlierConversationFixture();
    jest.mocked(useConversationSessions).mockReturnValue(f.store);
    try {
      await render(f.renderScreen());
      await f.openEarlier(entry);
      expect(f.activeId()).toBe(f.earlier);
      await act(async () => f.store.setDraft(f.earlier, 'Synthetic draft'));
      await leaveAndReturn(f);
      expect(f.activeId()).toBe(f.earlier);
      expect(f.session().draft).toBe('Synthetic draft');
      expect(f.send).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('a return after a failed check keeps the earlier conversation and its typed text', async () => {
  const f = await earlierConversationFixture();
  jest.mocked(useConversationSessions).mockReturnValue(f.store);
  try {
    await render(f.renderScreen());
    await f.openEarlier('reply');
    await act(async () => f.store.setDraft(f.earlier, 'Synthetic draft'));
    f.failModel();
    await act(async () => f.store.send(f.earlier, f.send));
    expect(f.activeId()).toBe(f.earlier);
    f.restoreModel();
    await leaveAndReturn(f);
    expect(f.activeId()).toBe(f.earlier);
    expect(f.session().draft).toBe('Synthetic draft');
    expect(f.send).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test.each(['while the app is away', 'after the return'])(
  'a Send left during its check sends nothing when the check ends %s',
  async end => {
    const appState = mockDirectPhotoAppState();
    const f = await earlierConversationFixture();
    jest.mocked(useConversationSessions).mockReturnValue(f.store);
    try {
      await render(f.renderScreen());
      await f.openEarlier('reply');
      const input = () => screen.getByTestId('rag-conversation-input');
      await fireEvent.changeText(input(), 'Synthetic draft');
      let resolve!: (model: string) => void;
      f.resolveModel.mockImplementationOnce(
        () => new Promise(done => (resolve = done)),
      );
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      expect(f.session().preparingSend).toBe(true);
      f.setForeground(false);
      await act(() => appState.phase('inactive'));
      if (end === 'while the app is away') await act(async () => resolve('b'));
      f.setForeground(true);
      await act(() => appState.phase('active'));
      if (end === 'after the return') await act(async () => resolve('b'));
      await waitFor(() => expect(f.session().preparingSend).toBeFalsy());
      await act(async () => {
        await screen.rerender(f.renderScreen());
      });
      expect(
        await screen.findByText(t('ragConversation.preflight.failed')),
      ).toBeTruthy();
      expect(input().props.value).toBe('Synthetic draft');
      expect(f.send).not.toHaveBeenCalled();
    } finally {
      f.close();
      appState.restore();
    }
  },
);
