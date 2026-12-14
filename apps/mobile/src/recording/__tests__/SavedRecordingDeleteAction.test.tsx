import { act, render, screen, within } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { recordingLibraryService } from '../recordingLibraryService';
import type { RecordingSourceRecord } from '../recordingTypes';
import { SavedRecordingDeleteAction } from '../SavedRecordingDeleteAction';
import {
  SavedRecordingDeleteDockFixture,
  tapRecordingTrash,
  trashButton,
} from '../testSupport/SavedRecordingDeleteDockFixture';

jest.mock('../recordingLibraryService', () => ({
  recordingLibraryService: { deleteRecording: jest.fn() },
}));

const source = (id: string): RecordingSourceRecord => ({
  id,
  sourceKind: 'audio_recording',
  title: 'Synthetic ' + id,
  effectiveAt: '2035-01-01T01:00:00Z',

  recordedAt: '2035-01-01T01:00:00Z',
  ingestedAt: '2035-01-01T01:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
});

function route() {
  let current = true;
  const subscriptions = new Set<() => void>();
  return {
    isCurrent: () => current,
    subscribe(listener: () => void) {
      subscriptions.add(listener);
      return () => {
        subscriptions.delete(listener);
      };
    },
    set(value: boolean) {
      current = value;
      subscriptions.forEach(listener => listener());
    },
  };
}

const remove = jest.mocked(recordingLibraryService.deleteRecording);

beforeEach(() => {
  remove.mockReset();
});
afterEach(() => {
  jest.restoreAllMocks();
});

test.each([false, true])(
  'native Delete approves once and reports only deferred cleanup before Back (%s)',
  async audioCleanupPending => {
    const owner = route();
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const order: string[] = [];
    let finish!: () => void;
    remove.mockImplementation(async id => {
      order.push('delete:' + id);
      await new Promise<void>(resolve => {
        finish = resolve;
      });
      order.push('source committed');
      return { audioCleanupPending };
    });
    const onDeleted = jest.fn(() => {
      order.push('back');
    });
    await render(
      <SavedRecordingDeleteDockFixture
        active
        routeOwner={owner}
        source={source('first')}
        onDeleted={onDeleted}
        onBusyChange={busy => order.push(busy ? 'busy' : 'ready')}
      />,
    );
    expect(screen.getByTestId(trashButton)).toHaveProp(
      'accessibilityHint',
      '확인 창을 연 뒤 이 녹음을 삭제해요.',
    );
    await tapRecordingTrash();
    const destructive = alert.mock.calls[0]?.[2]?.find(
      item => item.style === 'destructive',
    )?.onPress;
    expect(destructive).toBeDefined();
    await act(() => {
      destructive?.();
      destructive?.();
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith('first');
    expect(screen.getByTestId('recording-delete-progress')).toBeVisible();
    expect(onDeleted).not.toHaveBeenCalled();
    await act(async () => {
      finish();
    });
    expect(alert).toHaveBeenCalledTimes(audioCleanupPending ? 2 : 1);
    if (audioCleanupPending) {
      expect(alert).toHaveBeenLastCalledWith(
        '기록은 삭제됐고 오디오 파일 정리를 다시 시도할게요.',
      );
      expect(alert.mock.invocationCallOrder[1]).toBeLessThan(
        onDeleted.mock.invocationCallOrder[0]!,
      );
    }
    expect(order).toEqual([
      'busy',
      'delete:first',
      'source committed',
      'ready',
      'back',
    ]);
  },
);

test('Cancel and a route-retired native alert cannot approve a later target', async () => {
  const first = route(),
    second = route();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const ui = await render(
    <SavedRecordingDeleteDockFixture
      active
      routeOwner={first}
      source={source('first')}
    />,
  );
  await tapRecordingTrash();
  const oldButtons = alert.mock.calls[0]?.[2];
  await act(() => {
    oldButtons?.find(item => item.style === 'cancel')?.onPress?.();
  });
  await tapRecordingTrash();
  const retired = alert.mock.calls[1]?.[2]?.find(
    item => item.style === 'destructive',
  )?.onPress;
  await act(() => first.set(false));
  await ui.rerender(
    <SavedRecordingDeleteDockFixture
      active
      routeOwner={second}
      source={source('second')}
    />,
  );
  await tapRecordingTrash();
  await act(() => {
    retired?.();
    oldButtons?.find(item => item.style === 'destructive')?.onPress?.();
  });
  expect(remove).not.toHaveBeenCalled();
  const accepted = alert.mock.calls[2]?.[2]?.find(
    item => item.style === 'destructive',
  )?.onPress;
  expect(accepted).toBeDefined();
  remove.mockResolvedValue({ audioCleanupPending: false });
  await act(async () => {
    accepted?.();
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith('second');
});

test.each(['failure', 'retired'] as const)('no Back after %s', async mode => {
  const owner = route();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let finish!: () => void;
  remove.mockImplementation(async () => {
    await new Promise<void>(resolve => {
      finish = resolve;
    });
    if (mode === 'failure') throw new Error('Synthetic deletion rejection');
    return { audioCleanupPending: false };
  });
  const back = jest.fn();
  await render(
    <SavedRecordingDeleteDockFixture
      active
      routeOwner={owner}
      source={source('first')}
      onDeleted={back}
    />,
  );
  await tapRecordingTrash();
  await act(() => {
    alert.mock.calls[0]?.[2]
      ?.find(item => item.style === 'destructive')
      ?.onPress?.();
  });
  if (mode === 'retired') {
    await act(() => owner.set(false));
    await act(() => owner.set(true));
  }
  await act(async () => {
    finish();
  });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
  if (mode === 'failure')
    expect(screen.getByTestId('saved-recording-delete-error')).toBeVisible();
});

test.each([false, true])(
  'publishes one icon-only native trash action, compact=%s',
  async compact => {
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation(() => undefined);
    const owner = route();
    const withoutHost = await render(
      <SavedRecordingDeleteAction
        active
        routeOwner={owner}
        source={source('first')}
      />,
    );
    expect(screen.queryByTestId(trashButton)).toBeNull();
    await withoutHost.unmount();
    await render(
      <SavedRecordingDeleteDockFixture
        compact={compact}
        active
        routeOwner={owner}
        source={source('first')}
      />,
    );
    const surface = screen.getByTestId('navigation-page-action-surface');
    expect(surface.props.layoutMode).toBe(compact ? 'bottom' : 'right');
    expect(surface.props.actions).toEqual([
      expect.objectContaining({
        testID: trashButton,
        systemImageName: 'trash',
        accessibilityLabel: '녹음 삭제',
      }),
    ]);
    expect(surface.props.actions[0].showsTitleWithSystemImage).not.toBe(true);
    const body = within(screen.getByTestId('recording-detail-body'));
    expect(body.queryByTestId(trashButton)).toBeNull();
    expect(body.queryByText('녹음 삭제')).toBeNull();
    await tapRecordingTrash();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  },
);
