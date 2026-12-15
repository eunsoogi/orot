import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { t } from '../../i18n';
import {
  article,
  second,
  openReport,
  installReportAppState,
  reportNativeWitness,
} from '../testSupport/generatedReportPublicSourceFixture';
jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(reportNativeWitness().adapter);
});
afterEach(() => jest.restoreAllMocks());

test('Records reopens the exact saved Web item and PMC article only after tapping, without changing the route', async () => {
  const { f, nav, local, resolve, browser } = await openReport();
  try {
    const report = nav.getSnapshot().currentRoute.key;
    expect(local).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByRole('link', { name: 'Second original' }),
    );
    await waitFor(() => expect(browser).toHaveBeenCalledWith(second));
    expect(browser.mock.calls).toEqual([[second]]);
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        turnId: 'public-report',
        sessionId: 'selected',
        sessionVersion: 0,
      }),
      0,
      expect.any(AbortSignal),
    );
    await fireEvent.press(
      screen.getByRole('button', {
        name: t('ragConversation.conversation.moreEvidence', { count: 1 }),
      }),
    );
    expect(screen.queryByText('Mismatched publication')).toBeNull();
    expect(screen.queryByText('Malformed external snapshot')).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: 'Synthetic publication' }),
    );
    await waitFor(() =>
      expect(browser.mock.calls).toEqual([[second], [article]]),
    );
    expect(resolve).toHaveBeenLastCalledWith(
      expect.objectContaining({ turnId: 'public-report' }),
      1,
      expect.any(AbortSignal),
    );
    expect(nav.getSnapshot().currentRoute.key).toBe(report);
    expect(screen.queryByTestId('ai-feature-source-detail')).toBeNull();
  } finally {
    f.close();
  }
});

test('a hidden session cannot open even an already rendered original', async () => {
  const { f, resolve, browser } = await openReport();
  try {
    await act(async () => {
      await f.storage.hideSession('selected', 0);
    });
    expect(await screen.findByText('현재 열 수 없는 자료예요.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'First original' })).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test.each(['native Back', 'deletion'] as const)(
  'losing ownership from %s cancels a resolved URL still held before OS dispatch',
  async event => {
    const { f, nav, resolve, browser } = await openReport();
    const realResolve = resolve.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>(finish => {
      release = finish;
    });
    let proved = false;
    resolve.mockImplementationOnce(async (...args) => {
      const resolved = await realResolve(...args);
      proved = resolved?.kind === 'external';
      await held;
      return resolved;
    });
    try {
      await fireEvent.press(
        screen.getByRole('link', { name: 'First original' }),
      );
      await waitFor(() => expect(proved).toBe(true));
      const route = nav.getSnapshot().currentRoute.key;
      const signal = resolve.mock.calls[0]?.[2];
      expect(signal?.aborted).toBe(false);
      await act(() => {
        if (event === 'deletion') notifyLocalSourceDeleted();
        else expect(nav.reconcileNativeBack(route)).toBe(true);
        expect(signal?.aborted).toBe(true);
      });
      await act(release);
      expect(browser).not.toHaveBeenCalled();
    } finally {
      release();
      f.close();
    }
  },
);

test('a browser trip retains the report and an actual visibility event invalidates it', async () => {
  const move = installReportAppState();
  const { f, nav, browser, read } = await openReport();
  const execute = jest.spyOn(f.db, 'execute');
  const transaction = jest.spyOn(f.db, 'transaction');
  try {
    const route = nav.getSnapshot().currentRoute.key;
    const click = () =>
      fireEvent.press(screen.getByRole('link', { name: 'First original' }));
    await click();
    await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
    const beforeReturn = [
      execute.mock.calls.length,
      transaction.mock.calls.length,
    ];
    await move('background');
    expect(screen.getByText('Synthetic paragraph 1.')).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    await move('active');
    expect(await screen.findByText('Synthetic paragraph 1.')).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    expect([execute.mock.calls.length, transaction.mock.calls.length]).toEqual(
      beforeReturn,
    );
    expect(nav.getSnapshot().currentRoute.key).toBe(route);

    await click();
    await waitFor(() => expect(browser).toHaveBeenCalledTimes(2));
    await move('background');
    const hidden = await act(() => f.storage.hideSession('selected', 0));
    expect(screen.queryByText('Synthetic paragraph 1.')).toBeNull();
    await act(async () => {
      expect(await f.storage.undoHiddenSession('selected', hidden!)).toBe(2);
    });
    await act(() => notifyConversationVisibilityChanged());
    await move('active');
    expect(await screen.findByText('현재 열 수 없는 자료예요.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'First original' })).toBeNull();
    expect(browser).toHaveBeenCalledTimes(2);
  } finally {
    f.close();
  }
});

test.each(['active', 'background'] as const)(
  'catalog drops a committed hidden conversation report even when %s',
  async phase => {
    const move = installReportAppState();
    const { f } = await openReport();
    const row = 'generated-report-conversation:public-report';
    try {
      await fireEvent.press(screen.getByTestId('navigation-back'));
      expect(await screen.findByTestId(row)).toBeVisible();
      if (phase === 'background') await move('background');
      await act(async () => {
        expect(await f.storage.hideSession('selected', 0)).toBeDefined();
      });
      expect(screen.queryByTestId(row)).toBeNull();
      await move('active');
      expect(screen.queryByTestId(row)).toBeNull();
    } finally {
      f.close();
    }
  },
);

test.each(['before tap', 'after tap'] as const)(
  'a catalog rewrite %s shows only the unavailable notice, without source or citation access',
  async phase => {
    const { f, read, browser, resolve, rewrite, replaceBeforeRead } =
      await openReport(true);
    try {
      expect(
        screen.getByRole('link', { name: 'First original' }),
      ).toBeVisible();
      await fireEvent.press(screen.getByTestId('navigation-back'));
      const row = await screen.findByTestId(
        'generated-report-conversation:public-report',
      );
      if (phase === 'before tap') await rewrite();
      else replaceBeforeRead();
      await fireEvent.press(row);
      expect(
        await screen.findByText('현재 열 수 없는 자료예요.'),
      ).toBeVisible();
      const hidden = { includeHiddenElements: true };
      expect(
        screen.queryByText(/Synthetic paragraph 1|Replacement body/, hidden),
      ).toBeNull();
      expect(screen.queryByRole('link', hidden)).toBeNull();
      expect(
        screen.queryByRole('button', {
          ...hidden,
          name: /Replacement citation|Synthetic publication/,
        }),
      ).toBeNull();
      expect(
        screen.queryByText(/Replacement source|Replacement citation/, hidden),
      ).toBeNull();
      expect(
        screen.queryAllByTestId(/^generated-report-source-citation-/, hidden),
      ).toHaveLength(0);
      expect(
        screen.queryByTestId('ai-feature-source-content', hidden),
      ).toBeNull();
      expect(read).toHaveBeenCalledTimes(2);
      expect(resolve).not.toHaveBeenCalled();
      expect(browser).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);
