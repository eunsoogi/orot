import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { t } from '../../i18n';
import { ConversationComposer } from '../ConversationComposer';
import { ConversationOwnedComposer } from '../ConversationOwnedComposer';
import { conversationComposerLayout } from '../conversationComposerLayout';
import { createConversationPhotoDrafts } from '../conversationPhotoDraft';
import { createConversationPhotoRetirement } from '../conversationPhotoRetirement';
import { createConversationSessions } from '../conversationSessions';
import type { ConversationSessions } from '../conversationSessionTypes';
import { useConversationPhotoControls } from '../useConversationPhotoControls';

const opener = 'rag-conversation-composer-details';
const sheet = () => within(screen.getByTestId(opener + '-sheet'));
const retryLabel = () => t('ragConversation.photo.retryCleanup');

test('budgets the otherwise standalone photo Retry and retires only its exact Details owner', async () => {
  const original = Dimensions.get('window');
  Dimensions.set({ window: { ...original, width: 320, fontScale: 2.6 } });
  const ready = new Set<string>();
  const fence = jest.fn(async (sourceId: string) => {
    if (!ready.has(sourceId))
      throw new Error('synthetic protected cleanup failure');
  });
  const drafts = createConversationPhotoDrafts({
    pick: async () => null,
    discard: async () => {},
  });
  const retirement = createConversationPhotoRetirement({
    fence,
    discard: async () => {},
  });
  const store = {
    photoDrafts: drafts,
    photoRetirement: retirement,
    photoDeliveryAvailable: false,
    selectionEpoch: () => 0,
  } as unknown as ConversationSessions;
  let isCurrent = true;
  const current = () => isCurrent;
  let retryLatest: () => void = jest.fn();
  const short = conversationComposerLayout(165, 0, 2.6);
  expect(short).toEqual({ compact: true, maximumInputHeight: 102 });
  const roomy = conversationComposerLayout(320, 0, 2.6);
  function Harness({
    shortViewport = true,
  }: {
    readonly shortViewport?: boolean;
  }) {
    const photo = useConversationPhotoControls(store, 1, current);
    retryLatest = photo.onRetryCleanup;
    return (
      <ConversationComposer
        {...(shortViewport ? short : roomy)}
        busy={false}
        value="synthetic draft"
        photo={photo}
        onChangeText={jest.fn()}
        onSend={jest.fn()}
        onCancel={jest.fn()}
        isNoticeCurrent={current}
      />
    );
  }
  try {
    await expect(retirement.retire('first')).rejects.toThrow('synthetic');
    const view = await render(<Harness />);
    expect(screen.getByTestId('rag-conversation-input')).toBeOnTheScreen();
    expect(screen.getByTestId('rag-conversation-send')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: retryLabel() })).toBeNull();
    await fireEvent.press(screen.getByTestId(opener));
    const retry = sheet().getByRole('button', { name: retryLabel() });
    expect(StyleSheet.flatten(retry.props.style).minHeight).toBe(44);
    expect(
      sheet().getAllByText(t('ragConversation.photo.cleanupFailed')),
    ).toHaveLength(1);
    const first = retryLatest;

    await view.rerender(<Harness shortViewport={false} />);
    expect(sheet().getByRole('button', { name: retryLabel() })).toBeVisible();
    await view.rerender(<Harness />);

    isCurrent = false;
    await act(first);
    expect(fence).toHaveBeenCalledTimes(1);
    isCurrent = true;
    await act(async () => {
      await expect(retirement.retire('replacement')).rejects.toThrow(
        'synthetic',
      );
      ready.add('first');
      await retirement.retire('first');
    });
    expect(screen.queryByTestId(opener + '-sheet')).toBeNull();
    const before = fence.mock.calls.length;
    await act(first);
    expect(fence).toHaveBeenCalledTimes(before);
    await fireEvent.press(screen.getByTestId(opener));
    ready.add('replacement');
    await fireEvent.press(sheet().getByRole('button', { name: retryLabel() }));
    expect(fence.mock.calls.slice(before)).toEqual([['replacement']]);
    expect(screen.queryByTestId(opener)).toBeNull();
    await view.unmount();
  } finally {
    await act(() => Dimensions.set({ window: original }));
  }
});

test('a rendered photo retry cannot outlive its Details or selected composer', async () => {
  const original = Dimensions.get('window');
  Dimensions.set({ window: { ...original, width: 320, fontScale: 2.6 } });
  const fence = jest.fn(async () => {
    throw new Error('synthetic protected cleanup failure');
  });
  const retirement = createConversationPhotoRetirement({
    fence,
    discard: async () => {},
  });
  const store = {
    ...createConversationSessions(),
    photoRetirement: retirement,
  };
  const originalId = store.getSnapshot().activeId;
  const listeners = new Set<() => void>();
  let routeActive = true;
  const route = {
    isCurrent: () => routeActive,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const changeRoute = (active: boolean) => {
    routeActive = active;
    listeners.forEach(listener => listener());
  };
  function Host({ settingsOpen = false }: { readonly settingsOpen?: boolean }) {
    const current = useConversationVisibility(
      route.isCurrent,
      false,
      settingsOpen,
      false,
      { route },
    );
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const photo = useConversationPhotoControls(
      store,
      snapshot.activeId,
      current,
    );
    return (
      <ConversationOwnedComposer
        store={store}
        session={snapshot.sessions.find(row => row.id === snapshot.activeId)!}
        isEntryCurrent={current}
        controls={{
          photo,
          status: '',
          trailingAction: undefined,
          restart: undefined,
        }}
        {...conversationComposerLayout(165, 0, 2.6)}
        preflightError=""
        onSend={jest.fn()}
      />
    );
  }
  const captureRetry = async () => {
    await fireEvent.press(screen.getByTestId(opener));
    const button = sheet().getByRole('button', { name: retryLabel() });
    // Capture the actual Pressable callback before its native host retires.
    for (let node = button.unstable_fiber; node; node = node.return) {
      const press: unknown = node.memoizedProps?.onPress;
      if (
        node.memoizedProps?.accessibilityLabel === retryLabel() &&
        typeof press === 'function'
      )
        return press as () => void;
    }
    throw new Error('Missing mounted photo cleanup Retry handler');
  };
  const expectClosed = () =>
    expect(screen.queryByTestId(opener + '-sheet')).toBeNull();
  try {
    await expect(retirement.retire('pending')).rejects.toThrow('synthetic');
    const receipt = retirement.recoveryOwner();
    const view = await render(<Host />);
    const beforeSettings = await captureRetry();
    await view.rerender(<Host settingsOpen />);
    expectClosed();
    await view.rerender(<Host />);
    expectClosed();
    await act(beforeSettings);
    expect(fence).toHaveBeenCalledTimes(1);

    const beforeNewSession = await captureRetry();
    await act(() => store.create());
    expect(store.getSnapshot().activeId).not.toBe(originalId);
    expectClosed();
    await act(beforeNewSession);
    expect(fence).toHaveBeenCalledTimes(1);

    const beforeBetweenPaints = await captureRetry();
    await act(() => {
      changeRoute(false);
      changeRoute(true);
      beforeBetweenPaints();
    });
    expectClosed();
    expect(fence).toHaveBeenCalledTimes(1);
    expect(retirement.recoveryOwner()).toBe(receipt);
    await fireEvent.press(screen.getByTestId(opener));
    await fireEvent.press(sheet().getByRole('button', { name: retryLabel() }));
    expect(fence).toHaveBeenCalledTimes(2);
    await view.unmount();
  } finally {
    store.dispose();
    await act(() => Dimensions.set({ window: original }));
  }
});
