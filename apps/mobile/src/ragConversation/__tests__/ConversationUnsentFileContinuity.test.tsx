import '../testSupport/mockSelectedFileAuthorization';
import '../testSupport/mockConversationFilePicker';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  captureEnabledButton,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import {
  consumeVerifiedConversationFile,
  invalidateConversationFileDraft,
  pickConversationFile,
  removeConversationFile,
} from '../conversationFileNativeModule';
import { renderOwnedFileComposer } from '../testSupport/ownedFileComposer';

const draft = ' \t\n합성  질문\n 중간\t줄\n ';
const chip = 'conversation-file-selection';
const remove = () => screen.getByRole('button', { name: '첨부 파일 제거' });
const input = () => screen.getByTestId('rag-conversation-input');
const sendButton = () => screen.getByTestId('rag-conversation-send');

function expectNoFile() {
  expect(
    screen.queryByTestId(chip, { includeHiddenElements: true }),
  ).toBeNull();
  expect(
    screen.queryByTestId('conversation-file-remove', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
}

async function stage() {
  jest.clearAllMocks();
  const app = captureDisplayTransitions();
  let unlocked = true;
  const scene = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => unlocked,
  });
  const send = jest.fn();
  const commits = monitorDisplayCommits();
  const f = await renderOwnedFileComposer(draft, send, {
    wrapper: commits.wrapper,
  });
  const [key] = jest.mocked(pickConversationFile).mock.calls[0]!;

  return {
    ...f,
    commits,
    key,
    send,
    move: app.move,
    lock() {
      unlocked = false;
      app.lock();
    },
    unlock() {
      unlocked = true;
      app.unlock();
    },
    expectIdle() {
      expect(pickConversationFile).toHaveBeenCalledTimes(1);
      expect(ports.authorization).not.toHaveBeenCalled();
      expect(ports.grant).not.toHaveBeenCalled();
      expect(ports.confirm).not.toHaveBeenCalled();
      expect(consumeVerifiedConversationFile).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
    async close() {
      commits.stop();
      await f.view.unmount();
      f.store.dispose();
      scene.restore();
      app.restore();
    },
  };
}

test('keeps an unsent TXT and its exact draft on every transition until explicit removal', async () => {
  const f = await stage();
  try {
    const selection = screen.getByTestId(chip);
    const checkRemove = captureEnabledButton(remove);
    const checkSend = captureEnabledButton(sendButton);
    const label = within(selection).getByText('TXT 파일 11 B');
    const owner = f.store.directPhotoDrafts;
    const editor = input();
    const unchanged = () => {
      expect(screen.getByTestId(chip)).toBe(selection);
      expect(selection).toBeVisible();
      expect(within(selection).getByText('TXT 파일 11 B')).toBe(label);
      expect(label).toBeVisible();
      expect(label).toHaveTextContent('TXT 파일 11 B');
      checkRemove();
      checkSend();
      expect(f.store.directPhotoDrafts).toBe(owner);
      expect(f.store.getSnapshot().activeId).toBe(f.id);
      expect(input()).toBe(editor);
      expect(editor.props.value).toBe(draft);
      expect(f.draftOf()).toBe(draft);
      expect(screen.queryAllByRole('alert')).toHaveLength(0);
      expect(invalidateConversationFileDraft).not.toHaveBeenCalled();
      expect(removeConversationFile).not.toHaveBeenCalled();
      f.expectIdle();
    };
    unchanged();
    f.commits.watch(unchanged);
    await exerciseDisplayTransitions(f, unchanged);

    expect(f.commits.stop()).toBeGreaterThan(0);

    await fireEvent.press(remove());
    expect(removeConversationFile).toHaveBeenCalledTimes(1);
    expect(removeConversationFile).toHaveBeenCalledWith(f.key, f.receipt.id);
    expectNoFile();
    await act(() => f.lock());
    await act(() => f.unlock());
    expectNoFile();
    expect(input().props.value).toBe(draft);
    expect(f.draftOf()).toBe(draft);
    f.expectIdle();
  } finally {
    await f.close();
  }
});

test('only an unlocked send tap rechecks access, and a refusal keeps the TXT', async () => {
  const f = await stage();
  try {
    const selection = screen.getByTestId(chip);
    const checkRemove = captureEnabledButton(remove);
    jest.mocked(ports.authorization).mockResolvedValueOnce(null);
    await act(() => f.move('inactive'));
    await act(() => f.move('background'));
    await act(() => f.lock());
    // The app can become active before protected files become readable.
    await act(() => f.move('active'));
    expect(f.store.directPhotoDrafts.paused()).toBe(true);
    await fireEvent.press(sendButton());
    f.expectIdle();
    expect(screen.getByTestId(chip)).toBe(selection);
    checkRemove();
    await act(() => f.unlock());
    expect(f.store.directPhotoDrafts.paused()).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    f.expectIdle();

    await fireEvent.press(sendButton());
    expect(ports.authorization).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/파일 첨부를 지원하지/);
    expect(ports.grant).not.toHaveBeenCalled();
    expect(ports.confirm).not.toHaveBeenCalled();
    expect(consumeVerifiedConversationFile).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(screen.getByTestId(chip)).toBe(selection);
    checkRemove();
    expect(input().props.value).toBe(draft);
    expect(f.draftOf()).toBe(draft);
    expect(invalidateConversationFileDraft).not.toHaveBeenCalled();
    expect(removeConversationFile).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test.each(['separate commits', 'the same commit'])(
  'switching sessions and returning in %s while locked retires the TXT',
  async timing => {
    const f = await stage();
    try {
      await act(() => f.lock());
      expect(screen.getByTestId(chip)).toBeVisible();
      expect(remove()).toBeEnabled();
      expect(invalidateConversationFileDraft).not.toHaveBeenCalled();

      // A switch back before React paints the other composer still loses ownership.
      await act(() => {
        f.store.create();
        expect(f.store.getSnapshot().activeId).not.toBe(f.id);
        if (timing === 'the same commit') f.store.select(f.id);
      });
      expectNoFile();
      expect(invalidateConversationFileDraft).toHaveBeenCalledWith(f.key);
      if (timing === 'separate commits') {
        expect(input().props.value).toBe('');
        expect(f.draftOf()).toBe(draft);
        await act(() => f.store.select(f.id));
      }
      expect(f.store.getSnapshot().activeId).toBe(f.id);
      await act(() => f.unlock());
      expectNoFile();
      expect(input().props.value).toBe(draft);
      expect(f.draftOf()).toBe(draft);
      f.expectIdle();
    } finally {
      await f.close();
    }
  },
);
