import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, View } from 'react-native';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { deferred } from '../../../test-support/deferred';
import RecordingLibrarySummaryRow from '../../recording/RecordingLibrarySummaryRow';
import { source as recording } from '../../transcription/testSupport/transcriptEvidenceServiceFixtures';
import { conversationShareFixture } from '../testSupport/conversationShareFixture';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';

const state = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = state;
  jest.restoreAllMocks();
});

const key = 'conversation:target';
const swipe = (id = key) => screen.getByTestId(`generated-report-swipe-${id}`);
const face = () => screen.getByTestId(`generated-report-${key}`);
const reveal = (id = key) =>
  fireEvent(swipe(id), 'materialSwipeReveal', {
    nativeEvent: { revealed: true },
  });
const invoke = (index: number, actionID: string) =>
  fireEvent(swipe(), 'materialSwipeAction', {
    nativeEvent: { index, actionID },
  });
const voiceShare = () =>
  fireEvent(face(), 'accessibilityAction', {
    nativeEvent: { actionName: 'share-catalog-material' },
  });

async function mount(width: number) {
  if (recording.sourceKind !== 'audio_recording')
    throw Error('Invalid fixture');
  const f = await conversationShareFixture();
  await f.save('second', {
    entryIntent: 'possibilities',
    answer: 'Synthetic other answer',
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const open = jest.fn();
  const recordShare = jest.fn();
  let current = true;
  const listeners = new Set<() => void>();
  const ownership = {
    isCurrent: () => current,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
  const view = await render(
    <View style={{ width }}>
      <RecordingLibrarySummaryRow
        summary={{
          source: recording,
          durationMs: 2000,
          transcriptReviewState: 'unreviewed',
        }}
        materialRow
        disabled={false}
        divider={false}
        revealed={false}
        onOpen={jest.fn()}
        onPlay={jest.fn()}
        onShare={recordShare}
        onDelete={jest.fn()}
        onRevealedChange={jest.fn()}
      />
      <GeneratedReportBrowser
        destination
        ownership={ownership}
        open={async () => f.reader}
        onOpenDestination={open}
      />
    </View>,
  );
  await screen.findByTestId(`generated-report-swipe-${key}`);
  return {
    ...f,
    alert,
    open,
    recordShare,
    leave() {
      current = false;
      listeners.forEach(notify => notify());
    },
    async dispose() {
      await view.unmount();
      f.close();
    },
  };
}

test.each([320, 1024])(
  'the %i pt catalog and recording use the same two-action native surface',
  async width => {
    const f = await mount(width);
    try {
      const reference = screen.getByTestId(
        `recording-library-item-${recording.id}`,
      );
      expect(swipe().type).toBe(reference.type);
      expect(swipe().props.materialRevealed).toBe(false);
      const [share, remove] = swipe().props.materialActions;
      expect(share).toMatchObject({
        label: '공유',
        tone: 'primary',
        symbol: 'square.and.arrow.up',
        iconOnly: true,
      });
      expect(remove).toMatchObject({
        label: '삭제',
        tone: 'destructive',
        symbol: 'trash',
        iconOnly: true,
      });
      expect(reference.props.materialActions).toMatchObject([
        { symbol: share.symbol, tone: share.tone },
        { symbol: remove.symbol, tone: remove.tone },
      ]);
      expect(face().props.accessibilityActions).toEqual([
        { name: 'share-catalog-material', label: '공유' },
        { name: 'remove-catalog-material', label: '삭제' },
      ]);
      await invoke(0, share.testID);
      await invoke(1, remove.testID);
      await reveal();
      expect(swipe().props.materialRevealed).toBe(true);
      const retained = swipe().props.onMaterialSwipeAction;
      await invoke(0, remove.testID);
      const other = 'conversation:second';
      await reveal(other);
      expect(swipe(other).props.materialRevealed).toBe(true);
      expect(swipe().props.materialRevealed).toBe(false);
      await act(() =>
        retained({ nativeEvent: { index: 0, actionID: share.testID } }),
      );
      expect(f.native.prepare).not.toHaveBeenCalled();
      expect(f.alert).not.toHaveBeenCalled();
      expect(f.open).not.toHaveBeenCalled();
      await reveal();
      expect(swipe(other).props.materialRevealed).toBe(false);
      await invoke(0, share.testID);
      await waitFor(() =>
        expect(f.native.retire).toHaveBeenCalledWith(f.token),
      );
      expect(f.native.prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'target',
          anchor: screen.getByTestId(
            /^generated-report-owner-.*-conversation:target$/u,
          ).props.testID,
        }),
      );
      expect(f.native.present).toHaveBeenCalledTimes(1);
      expect(swipe().props.materialRevealed).toBe(false);
      expect(f.recordShare).not.toHaveBeenCalled();
      expect(f.alert).not.toHaveBeenCalled();
      await voiceShare();
      await waitFor(() => expect(f.native.present).toHaveBeenCalledTimes(2));
      await reveal();
      await invoke(1, remove.testID);
      await waitFor(() => expect(f.alert).toHaveBeenCalledTimes(1));
      const buttons = f.alert.mock.calls[0]?.[2];
      expect(buttons?.map(button => button.text)).toEqual(['취소', '삭제']);
      await act(() => {
        buttons?.[0]?.onPress?.();
      });
      await fireEvent.press(face());
      expect(f.open).toHaveBeenCalledWith(expect.objectContaining({ key }));
      expect(f.native.prepare).toHaveBeenCalledTimes(2);
    } finally {
      await f.dispose();
    }
  },
);

test.each(['leave', 'protection', 'inactive', 'background', 'another row'])(
  'a pending chooser is single-use and retires on %s',
  async reason => {
    const move = installReportAppState();
    const f = await mount(320);
    const activity = deferred<string>();
    try {
      f.native.present.mockReturnValueOnce(activity.promise);
      await voiceShare();
      await waitFor(() => expect(f.native.present).toHaveBeenCalledTimes(1));
      await voiceShare();
      expect(f.native.prepare).toHaveBeenCalledTimes(1);
      const displayed = face();
      if (reason === 'another row') await reveal('conversation:second');
      else if (reason === 'inactive' || reason === 'background') {
        await move(reason);
        expect(face()).toBe(displayed);
        await move('active');
        expect(face()).toBe(displayed);
      } else
        await act(() => {
          if (reason === 'leave') f.leave();
          else f.scene.lock();
        });
      if (reason === 'protection') {
        expect(face()).toBe(displayed);
        await act(() => f.scene.unlock());
        expect(face()).toBe(displayed);
      }
      expect(f.native.retire).toHaveBeenCalledWith(f.token);
      await act(async () => {
        activity.resolve('unavailable');
      });
      expect(f.alert).not.toHaveBeenCalled();
      expect(f.open).not.toHaveBeenCalled();
    } finally {
      activity.resolve('cancelled');
      await f.dispose();
    }
  },
);
