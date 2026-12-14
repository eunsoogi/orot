import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';
import { ActionSheetIOS, AppState } from 'react-native';
import { EncounterReviewActions } from '../../encounterReview/EncounterReviewActions';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { t } from '../../i18n';
import * as protection from '../../storage/nativeProtectedData';
import { generateRecordingTitle } from '../recordingTitleGeneration';
import { useRecordingTitleProposal } from '../useRecordingTitleProposal';

jest.mock('../recordingTitleGeneration', () => ({
  generateRecordingTitle: jest.fn(),
}));

test.each(['save', 'retire', 'return'] as const)(
  'only an explicit AI menu choice starts a title and a current draft can be saved: %s',
  async scenario => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const move = installReportAppState();
    let active = true;
    const listeners = new Set<() => void>();
    const owner = {
      isCurrent: () => active,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const generation = new AbortController();
    const save = jest.fn(async () => {
      generation.abort();
      return true;
    });
    const model = jest.mocked(generateRecordingTitle);
    model.mockReset();
    model.mockResolvedValue({
      title: '운동 상담',
      signal: generation.signal,
      save,
      discard: () => generation.abort(),
    });
    const saved = jest.fn();
    const analyze = jest.fn();
    const show = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    const dismiss = jest
      .spyOn(ActionSheetIOS, 'dismissActionSheet')
      .mockImplementation(() => {});
    try {
      function Harness() {
        const action = useRecordingTitleProposal(
          'synthetic-source',
          owner,
          saved,
        );
        return (
          <>
            <EncounterReviewActions
              status="idle"
              hasPending={false}
              disabled={false}
              saveDisabled
              onStart={analyze}
              onSave={() => {}}
              onDeny={() => {}}
              onRestore={() => {}}
              onCancel={() => {}}
              titleAction={{
                sourceId: 'synthetic-source',
                owner,
                disabled: action.busy || action.draft,
                run: action.start,
              }}
            />
            {action.view}
          </>
        );
      }
      await render(<Harness />);
      expect(model).not.toHaveBeenCalled();
      expect(screen.getByTestId('recording-analysis-menu')).toHaveProp(
        'accessibilityHint',
        t('recording.detail.analysisActionsHint'),
      );
      if (scenario === 'return') {
        await fireEvent.press(screen.getByTestId('recording-analysis-menu'));
        const [staleMenu, staleSelect] = show.mock.lastCall!;
        const index = staleMenu.options.indexOf(t('recording.detail.aiTitle'));
        await move('inactive');
        expect(dismiss).toHaveBeenCalledTimes(1);
        await fireEvent.press(screen.getByTestId('recording-analysis-menu'));
        expect(show).toHaveBeenCalledTimes(1);
        await act(async () => staleSelect(index));
        await move('active');
        await act(async () => staleSelect(index));
        expect(model).not.toHaveBeenCalled();
        expect(screen.getByTestId('recording-analysis-menu')).toBeEnabled();
      }
      await fireEvent.press(screen.getByTestId('recording-analysis-menu'));
      const [menu, select] = show.mock.lastCall!;
      expect(model).not.toHaveBeenCalled();
      await act(async () =>
        select(menu.options.indexOf(t('recording.detail.aiTitle'))),
      );
      expect(
        await screen.findByTestId('recording-title-proposal'),
      ).toHaveTextContent('운동 상담');
      expect(analyze).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      if (scenario === 'return') {
        const title = screen.getByTestId('recording-title-proposal');
        // An app return keeps the same proposal usable with no re-check.
        await move('inactive');
        await move('active');
        expect(screen.getByTestId('recording-title-proposal')).toBe(title);
        expect(screen.getByTestId('recording-title-save')).toBeEnabled();
        expect(save).not.toHaveBeenCalled();
        await move('background');
        await move('active');
        expect(screen.getByTestId('recording-title-proposal')).toBe(title);
        expect(screen.getByTestId('recording-title-save')).toBeEnabled();
      }
      if (scenario === 'retire') {
        await act(async () => {
          active = false;
          listeners.forEach(listener => listener());
        });
        expect(screen.queryByTestId('recording-title-proposal')).toBeNull();
        expect(save).not.toHaveBeenCalled();
        expect(saved).not.toHaveBeenCalled();
        expect(model.mock.lastCall?.[1].aborted).toBe(true);
      } else {
        await fireEvent.press(screen.getByTestId('recording-title-save'));
        expect(save).toHaveBeenCalledTimes(1);
        expect(saved).toHaveBeenCalledWith('운동 상담');
      }
    } finally {
      AppState.currentState = phase;
      jest.restoreAllMocks();
    }
  },
);

test('direct title actions cannot cross a foreground epoch or source lifetime', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const move = installReportAppState();
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  const saved = jest.fn();
  const model = jest.mocked(generateRecordingTitle);
  model.mockReset();
  try {
    const { result, rerender, unmount } = await renderHook(
      (sourceId: string) => useRecordingTitleProposal(sourceId, owner, saved),
      { initialProps: 'source-a' },
    );
    const first = result.current.start;
    await move('inactive');
    await act(first);
    await move('active');
    await act(first);
    expect(model).not.toHaveBeenCalled();
    const resumed = result.current.start;
    await act(resumed);
    expect(model).toHaveBeenCalledTimes(1);

    await rerender('source-b');
    const intermediate = result.current.start;
    await rerender('source-a');
    await act(resumed);
    await act(intermediate);
    expect(model).toHaveBeenCalledTimes(1);
    await act(result.current.start);
    expect(model).toHaveBeenCalledTimes(2);
    await unmount();
  } finally {
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});

test('real native protection loss invalidates title actions even during active AppState', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  const availability = jest.fn(async () => false);
  type Listener = { loss: () => void; available?: () => void };
  const listeners = new Set<Listener>();
  jest.spyOn(protection, 'createNativeProtectedDataWitness').mockReturnValue({
    isForeground: () => true,
    readAvailability: availability,
    confirmAvailable: availability,
    subscribeToLoss(loss, foregroundOnly, available) {
      expect(foregroundOnly).toBe(false);
      const listener = { loss, available };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  const model = jest.mocked(generateRecordingTitle);
  model.mockReset();
  try {
    const saved = jest.fn();
    const { result, unmount } = await renderHook(() =>
      useRecordingTitleProposal('source', owner, saved),
    );
    const beforeLock = result.current.start;
    expect(availability).not.toHaveBeenCalled();
    await act(beforeLock);
    expect(availability).toHaveBeenCalledTimes(1);
    expect(model).not.toHaveBeenCalled();

    await act(async () => listeners.forEach(listener => listener.loss()));
    await act(result.current.start);
    expect(availability).toHaveBeenCalledTimes(1);
    availability.mockResolvedValue(true);
    await act(async () =>
      listeners.forEach(listener => listener.available?.()),
    );
    await act(beforeLock);
    expect(availability).toHaveBeenCalledTimes(1);
    expect(model).not.toHaveBeenCalled();
    await act(result.current.start);
    expect(availability).toHaveBeenCalledTimes(2);
    expect(model).toHaveBeenCalledTimes(1);
    await unmount();
  } finally {
    AppState.currentState = previous;
    jest.restoreAllMocks();
  }
});
