import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  draw,
  fixture,
  id,
  image,
  imageID,
  openerID,
} from '../testSupport/ownedColdPhotoDisplayFixture';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('stock saved photo bubble mounts and zooms only the exact owned cold JPEG; protection loss removes both', async () => {
  const f = fixture();
  const ui = await render(draw(f.owner));
  try {
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.read.mock.calls[0]?.[0]).toBe(id);
    expect(screen.getByTestId(imageID).props.source.uri).toBe(
      'data:image/jpeg;base64,' + image,
    );
    await fireEvent.press(screen.getByTestId(openerID));
    expect(
      screen.getByTestId('conversation-photo-viewer-image').props.source.uri,
    ).toBe('data:image/jpeg;base64,' + image);
    await act(async () => {
      f.stop.abort();
    });
    expect(screen.queryByTestId(imageID)).toBeNull();
    expect(screen.queryByTestId('conversation-photo-viewer-image')).toBeNull();
    expect(f.read.mock.calls[0]?.[1].aborted).toBe(true);
    expect(screen.getByText('Synthetic reply')).toBeVisible();
  } finally {
    await ui.unmount();
  }
});

test('the primary mounted scope needs its own native admission and withdraws its loan on retirement', async () => {
  const inherited = fixture();
  const route = '11111111-1111-4111-8111-111111111111';
  const token = '22222222-2222-4222-8222-222222222222';
  const oldDisplay = NativeModules.OwnedColdPhotoDisplayModule;
  const oldExecution = NativeModules.ConversationExecutionModule;
  const testWorkspace = () =>
    draw(inherited.owner, 1, true, true, undefined, true);
  let ui: Awaited<ReturnType<typeof render>> | undefined;
  try {
    delete NativeModules.OwnedColdPhotoDisplayModule;
    ui = await render(testWorkspace());
    expect(inherited.read).not.toHaveBeenCalled();
    expect(screen.queryByTestId(imageID)).toBeNull();
    await ui.unmount();
    ui = undefined;
    NativeModules.ConversationExecutionModule = {
      capturePhotoRouteGeneration: () => route,
      retirePhotoRouteGeneration: jest.fn(),
    };
    const close = jest.fn();
    NativeModules.OwnedColdPhotoDisplayModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      openOwnedColdPhotoDisplay: async () => token,
      isOwnedColdPhotoDisplayCurrent: () => true,
      admitsOwnedColdPhotoReply: (_: string, reply: string) => reply === id,
      readOwnedColdPhotoReply: async () => ({
        token,
        replyId: id,
        jpegs: [image],
      }),
      releaseOwnedColdPhotoReply: jest.fn(),
      closeOwnedColdPhotoDisplay: close,
    };
    ui = await render(testWorkspace());
    expect(await screen.findByTestId(imageID)).toBeVisible();
    await fireEvent.press(screen.getByTestId(openerID));
    await act(() =>
      DeviceEventEmitter.emit('OwnedColdPhotoDisplayRetired', token),
    );
    expect(close).toHaveBeenCalledWith(token);
    expect(screen.queryByTestId(imageID)).toBeNull();
    expect(screen.queryByTestId('conversation-photo-viewer-image')).toBeNull();
    expect(screen.getByText('Synthetic authored caption')).toBeVisible();
  } finally {
    await ui?.unmount();
    NativeModules.OwnedColdPhotoDisplayModule = oldDisplay;
    NativeModules.ConversationExecutionModule = oldExecution;
  }
});

test('a marker alone, nonmatching mounted session and explicit unavailable admission do not request pixels', async () => {
  const f = fixture();
  const ui = await render(draw());
  try {
    expect(screen.queryByTestId(imageID)).toBeNull();
    await ui.rerender(draw(f.owner, 2, true));
    expect(screen.getByText('Synthetic authored caption')).toBeVisible();
    await ui.rerender(draw({ ...f.owner, admits: () => false }));
    await ui.rerender(draw(f.owner, 1, false, false));
    expect(f.read).not.toHaveBeenCalled();
    expect(screen.queryByTestId(openerID)).toBeNull();
    expect(screen.getByText('Synthetic reply')).toBeVisible();
  } finally {
    await ui.unmount();
  }
});

test('an owned cold group renders in loan order and opens the selected member', async () => {
  const f = fixture();
  // Distinct inline projections let the mounted test observe identity and order.
  const jpegs = ['/9j/C//Z', image, '/9j/DP/Z'];
  const sources = jpegs.map(jpeg => 'data:image/jpeg;base64,' + jpeg);
  f.read.mockResolvedValue({ ...f.accepted, jpegs });
  const ui = await render(draw(f.owner, 1, true));
  try {
    expect(
      screen.getAllByTestId(imageID).map(node => node.props.source.uri),
    ).toEqual(sources);
    expect(screen.getAllByText('Synthetic authored caption')).toHaveLength(1);
    await fireEvent.press(screen.getAllByTestId(openerID)[1]!);
    expect(
      screen.getByTestId('conversation-photo-viewer-image').props.source.uri,
    ).toBe(sources[1]);
    await act(() => f.stop.abort());
    expect(screen.queryAllByTestId(imageID)).toHaveLength(0);
    expect(screen.queryByTestId('conversation-photo-viewer-image')).toBeNull();
    expect(screen.getByText('Synthetic authored caption')).toBeVisible();
  } finally {
    await ui.unmount();
  }
});

test('null, wrong exact generation/request and non-JPEG results remain empty', async () => {
  const f = fixture();
  const ui = await render(draw());
  try {
    for (const result of [
      null,
      { ...f.accepted, generation: {} },
      { ...f.accepted, photoReplyId: id + 'miss' },
      { ...f.accepted, jpegs: ['file:///not-a-display-projection'] },
      { ...f.accepted, jpegs: [image, 'file:///not-a-display-projection'] },
    ]) {
      f.read.mockResolvedValueOnce(result);
      await ui.rerender(draw({ ...f.owner }));
      expect(screen.queryByTestId(openerID)).toBeNull();
    }
    expect(f.read).toHaveBeenCalledTimes(5);
  } finally {
    await ui.unmount();
  }
});

test('a held result cannot reappear after session/owner replacement', async () => {
  const f = fixture();
  let finish: (() => void) | undefined;
  f.read.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = () => resolve(f.accepted);
      }),
  );
  const ui = await render(draw(f.owner));
  try {
    const abort = f.read.mock.calls[0]?.[1];
    await ui.rerender(draw(f.owner, 1, false, false));
    expect(abort?.aborted).toBe(true);
    await act(async () => {
      finish?.();
    });
    expect(screen.queryByTestId(openerID)).toBeNull();
    expect(screen.getByText('Synthetic reply')).toBeVisible();
  } finally {
    await ui.unmount();
  }
});

test.each(['current', 'admits'] as const)(
  'an unavailable synchronous %s proof retires the zoom and retains the caption',
  async predicate => {
    const f = fixture();
    let retired = false;
    const owner = {
      ...f.owner,
      [predicate]() {
        if (retired)
          throw new Error('Synthetic native authorizer unavailable.');
        return true;
      },
    };
    const ui = await render(draw(owner, 1, true));
    try {
      await fireEvent.press(screen.getByTestId(openerID));
      expect(
        screen.getByTestId('conversation-photo-viewer-image'),
      ).toBeVisible();
      retired = true;
      await ui.rerender(draw(owner, 1, true));
      expect(screen.queryByTestId(imageID)).toBeNull();
      expect(
        screen.queryByTestId('conversation-photo-viewer-image'),
      ).toBeNull();
      expect(screen.getByText('Synthetic authored caption')).toBeVisible();
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(f.read.mock.calls[0]?.[1].aborted).toBe(true);
    } finally {
      await ui.unmount();
    }
  },
);

test('the stock AppState subscription withdraws a cold preview without changing session props', async () => {
  const f = fixture();
  const phase = AppState.currentState;
  let signal = () => {};
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, next) => {
      signal = () => next('background');
      return { remove: jest.fn() };
    });
  AppState.currentState = 'active';
  try {
    const isActive = () => AppState.currentState === 'active';
    await render(draw(f.owner, 1, true, true, isActive));
    expect(screen.getByTestId(imageID)).toBeVisible();
    AppState.currentState = 'background';
    await act(signal);
    expect(f.read.mock.calls[0]?.[1].aborted).toBe(true);
    expect(screen.queryByTestId(imageID)).toBeNull();
    expect(screen.getByText('Synthetic authored caption')).toBeVisible();
  } finally {
    AppState.currentState = phase;
    listener.mockRestore();
  }
});
