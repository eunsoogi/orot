import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, Dimensions } from 'react-native';
import { mountSummaryRecent } from './testSupport/mountSummaryRecent';
import { appSpacing } from '../../layout/appSpacing';
import { listRecentMaterial } from '../../generatedReports/catalog';
import { refreshHold } from './testSupport/overviewRefreshHold';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import { selectConversationChoice } from '../../ragConversation/selectConversationChoice';
import { latestSummarySaveStatus as savedStatus } from './overviewHealthSummaryFixture';
import { Mounted, setup } from './testSupport/summaryRecovery';
jest.mock('../../ragConversation/conversationExecutionNative');
jest.setTimeout(30000);
const create = 'overview-artifact-health-summary-create';
const retrySave = 'overview-artifact-health-summary-retry-save';
const unsaved = 'overview-artifact-health-summary-unsaved';
const card = 'health-summary-card';
const readError = '저장한 건강 기록 요약을 불러오지 못했어요.';
const phase = AppState.currentState;

async function generate() {
  await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
  await fireEvent.press(screen.getByTestId(create));
}

async function expectUnsavedNotReadError() {
  expect(await screen.findByTestId(unsaved)).toHaveTextContent(
    '최근 요약을 저장하지 못했어요.',
  );
  expect(screen.queryByText(readError)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByTestId(card)).toBeNull();
}

test.each([
  [320, 1, false],
  [320, 1, true],
  [1024, 1, true],
  [507, 1, true],
  [320, 2, true],
] as const)(
  'detail save retry at width %i scale %i with archive outage %s',
  async (width, fontScale, outage) => {
    const original = Dimensions.get('window');
    Dimensions.set({ window: { ...original, width, fontScale } });
    const { f, append, store, props, open, probe } = await setup();
    append.mockRejectedValueOnce(new Error('synthetic summary write failure'));
    const recent = await mountSummaryRecent(f.database);
    let view = await render(<Mounted {...props} />);
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      open.mockClear();
      if (outage)
        open.mockRejectedValueOnce(new Error('Synthetic read outage'));
      await generate();
      await waitFor(() => expect(savedStatus(store)).toBe('failed'));
      await expectUnsavedNotReadError();
      expect(
        screen.getByRole('header', { name: '건강 기록 요약' }),
      ).toBeVisible();
      expect(
        screen.getByTestId('overview-artifact-health-summary'),
      ).toHaveStyle({ paddingHorizontal: appSpacing.lg, gap: appSpacing.xs });
      for (const name of ['저장 다시 시도', '분석하기']) {
        const button = screen.getByRole('button', { name });
        expect(button).toBeEnabled();
        expect(button).toHaveStyle({
          alignSelf: 'stretch',
          minHeight: 44,
          maxWidth: '100%',
        });
      }
      expect(recent.result.current.rows).toHaveLength(0);
      await view.unmount();
      view = await render(<Mounted {...props} />);
      await expectUnsavedNotReadError();
      expect(screen.getByTestId(create)).toBeEnabled();
      expect(open).not.toHaveBeenCalled();
      expect(await f.storage.list()).toHaveLength(0);
      expect(await listRecentMaterial(f.database)).toHaveLength(0);
      const text = f.saved.analysis.hypotheses[0]!.summary;
      expect(screen.queryByText(text)).toBeNull();
      probe.mockResolvedValueOnce(false);
      await fireEvent.press(screen.getByTestId(retrySave));
      expect(await screen.findByText(/잠금을 해제/)).toBeVisible();
      expect(screen.queryByText(text)).toBeNull();
      const gate = refreshHold();
      gate.hold();
      probe.mockImplementationOnce(async () => {
        await gate.wait();
        return true;
      });
      await fireEvent.press(screen.getByTestId(retrySave));
      expect(screen.getByTestId(retrySave)).toBeDisabled();
      await view.unmount();
      await act(async () => gate.release());
      view = await render(<Mounted {...props} />);
      await expectUnsavedNotReadError();
      expect(append).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByTestId(retrySave));
      const id = append.mock.calls[0]![0].id;
      await waitFor(() =>
        expect(recent.result.current.rows.map(row => row.id)).toEqual([id]),
      );
      if (outage) {
        // Only the successful retry may now reach the failing archive.
        expect(await screen.findByText(readError)).toBeVisible();
        expect(await f.storage.list()).toHaveLength(1);
        expect(await listRecentMaterial(f.database)).toHaveLength(1);
        expect(screen.queryByTestId(retrySave)).toBeNull();
        await fireEvent.press(
          screen.getByRole('button', { name: '다시 불러오기' }),
        );
      }
      await screen.findByTestId(card);
      expect(append).toHaveBeenCalledTimes(2);
      expect(append.mock.calls[1]![0].id).toBe(append.mock.calls[0]![0].id);
      expect(savedStatus(store)).toBe('saved');
      expect(screen.queryByTestId(unsaved)).toBeNull();
      expect(await f.storage.list()).toHaveLength(1);
      expect(f.synthesize).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      await recent.unmount();
      Dimensions.set({ window: original });
      store.dispose();
      f.close();
    }
  },
);

test('an unsaved newest Summary is reported over an older saved Summary instead of a read error', async () => {
  const { f, append, store, props, services } = await setup();
  let view = await render(<Mounted {...props} />);
  try {
    await generate();
    await screen.findByTestId(card);
    await view.unmount();
    // The newer Summary is asked from Conversation while At a Glance is away.
    append.mockRejectedValueOnce(new Error('synthetic summary write failure'));
    const id = store.getSnapshot().activeId;
    expect(selectConversationChoice(store, 'health-summary', () => true)).toBe(
      true,
    );
    const selected = store.getSnapshot().sessions.find(s => s.id === id)!;
    await store.sendQuickPrompt(
      id,
      selected.entryPrompt!,
      entryIntentSender(store, id, services.sendRagMessage),
    );
    await waitFor(() => expect(savedStatus(store)).toBe('failed'));
    expect(f.synthesize).toHaveBeenCalledTimes(2);
    view = await render(<Mounted {...props} />);
    await expectUnsavedNotReadError();
    expect(screen.getByTestId(retrySave)).toBeEnabled();
    // The older saved Summary is still stored; it does not stand in.
    expect(await f.storage.list()).toHaveLength(1);
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});

test('a genuine read failure of a saved Summary still shows the read error', async () => {
  const { f, store, open, props, append } = await setup();
  let view = await render(<Mounted {...props} />);
  try {
    await generate();
    await screen.findByTestId(card);
    await view.unmount();
    open.mockRejectedValueOnce(new Error('synthetic archive read failure'));
    view = await render(<Mounted {...props} />);
    expect(await screen.findByText(readError)).toBeVisible();
    expect(screen.queryByTestId(unsaved)).toBeNull();
    expect(screen.queryByTestId(retrySave)).toBeNull();
    await fireEvent.press(
      screen.getByTestId('overview-artifact-health-summary-retry'),
    );
    expect(await screen.findByTestId(card)).toBeVisible();
    expect(screen.queryByText(readError)).toBeNull();
    expect(append).toHaveBeenCalledTimes(1);
    expect(await listRecentMaterial(f.database)).toHaveLength(1);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});

registerOverviewNativeSceneFixture();
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
});

test.each(['provider', 'validation'] as const)(
  'a %s failure does not start an archive reload or a save',
  async stage => {
    const { f, store, open, props, append } = await setup();
    const view = await render(<Mounted {...props} />);
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      const before = open.mock.calls.length;
      if (stage === 'provider') f.failNextProvider();
      else f.failNextValidation();
      open.mockRejectedValueOnce(new Error('Unrelated archive outage'));
      await generate();
      expect(f.synthesize).toHaveBeenCalledTimes(1);
      expect(append).not.toHaveBeenCalled();
      expect(await f.storage.list()).toHaveLength(0);
      expect(await listRecentMaterial(f.database)).toHaveLength(0);
      expect(screen.queryByText(readError)).toBeNull();
      expect(open).toHaveBeenCalledTimes(before);
      expect(screen.queryByText('아직 만든 분석이 없어요.')).toBeNull();
      expect(screen.getByRole('button', { name: '분석하기' })).toBeEnabled();
      expect(screen.getByRole('alert')).toHaveTextContent(
        stage === 'provider' ? /AI 서비스/ : /분석 결과를 확인하지 못했어요/,
      );
      // Only explicit analysis can now reach the queued archive outage.
      await generate();
      expect(await screen.findByText(readError)).toBeVisible();
      await fireEvent.press(
        screen.getByRole('button', { name: '다시 불러오기' }),
      );
      expect(await screen.findByTestId(card)).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(f.synthesize).toHaveBeenCalledTimes(2);
      expect(append).toHaveBeenCalledTimes(1);
      expect(await f.storage.list()).toHaveLength(1);
    } finally {
      await view.unmount();
      store.dispose();
      f.close();
    }
  },
);
