import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  openReport,
  installReportAppState,
  reportNativeWitness,
} from '../testSupport/generatedReportPublicSourceFixture';

jest.mock('../../generatedReports/readers', () => ({
  ...jest.requireActual('../../generatedReports/readers'),
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
});
afterEach(() => jest.restoreAllMocks());
const click = () =>
  fireEvent.press(screen.getByRole('link', { name: 'First original' }));
const body = 'Synthetic paragraph 1.';

test.each([true, false])(
  'a native lock (event=%s) does not cancel the user-pressed citation or hide the body',
  async emit => {
    const native = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(native.adapter);
    const { f, resolve, browser } = await openReport();
    const realResolve = resolve.getMockImplementation()!;
    let release!: () => void;
    const held = new Promise<void>(finish => {
      release = finish;
    });
    let resolved = false;
    resolve.mockImplementationOnce(async (...args) => {
      const selected = await realResolve(...args);
      resolved = selected?.kind === 'external';
      await held;
      return selected;
    });
    try {
      await click();
      await waitFor(() => expect(resolved).toBe(true));
      const signal = resolve.mock.calls[0]?.[2];
      await act(() => {
        native.set(false, emit);
      });
      expect(signal?.aborted).toBe(false);
      await act(release);
      expect(screen.getByText(body)).toBeVisible();
      await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
    } finally {
      release();
      f.close();
    }
  },
);

test('a browser return retains the body while native data is locked', async () => {
  const move = installReportAppState();
  const native = reportNativeWitness();
  jest.mocked(conversationExecutionNative).mockReturnValue(native.adapter);
  const { f, browser, read } = await openReport();
  try {
    await click();
    await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
    await move('background');
    native.set(false);
    await move('active');
    expect(screen.getByText(body)).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.getByText(body)).toBeVisible();
  } finally {
    f.close();
  }
});

test('a successful link with no prompt departure does not grant an unrelated later foreground refresh', async () => {
  const move = installReportAppState();
  const native = reportNativeWitness();
  const instant = jest
    .spyOn(globalThis.performance, 'now')
    .mockReturnValue(100);
  jest.mocked(conversationExecutionNative).mockReturnValue(native.adapter);
  const { f, browser, read } = await openReport();
  try {
    await click();
    await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
    instant.mockReturnValue(1_000_000);
    await move('background');
    await move('active');
    expect(screen.getByText(body)).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('a pressed citation opens from the saved record without a native protection bridge', async () => {
  jest.mocked(conversationExecutionNative).mockReturnValue(null);
  const { f, resolve, browser } = await openReport();
  try {
    await click();
    expect(screen.getByText(body)).toBeVisible();
    await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
    expect(resolve).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('a verified returned body remains visible on native lock while JS reports active', async () => {
  const move = installReportAppState();
  const native = reportNativeWitness();
  jest.mocked(conversationExecutionNative).mockReturnValue(native.adapter);
  const { f, browser, read } = await openReport();
  try {
    await click();
    await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
    await move('background');
    await move('active');
    expect(await screen.findByText('Synthetic paragraph 1.')).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    expect(AppState.currentState).toBe('active');
    await act(() => native.set(false, true));
    expect(screen.getByText(body)).toBeVisible();
    expect(screen.getByText(body)).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test.each([
  ['inactive only', 'none'],
  ['late background', 'late'],
  ['prompt background', 'prompt'],
] as const)(
  'a selected browser citation observes inactive then %s without ordinary resume',
  async (_case, departure) => {
    const move = installReportAppState();
    const native = reportNativeWitness();
    const clock = jest
      .spyOn(globalThis.performance, 'now')
      .mockReturnValue(100);
    jest.mocked(conversationExecutionNative).mockReturnValue(native.adapter);
    const { f, nav, browser, read } = await openReport();
    try {
      const route = nav.getSnapshot().currentRoute.key;
      await click();
      await waitFor(() => expect(browser).toHaveBeenCalledTimes(1));
      await move('inactive');
      expect(screen.getByText(body)).toBeVisible();
      if (departure === 'late') clock.mockReturnValue(1_000_000);
      if (departure !== 'none') await move('background');
      expect(read).toHaveBeenCalledTimes(1);
      await move('active');
      expect(screen.getByText(body)).toBeVisible();
      expect(read).toHaveBeenCalledTimes(1);
      expect(nav.getSnapshot().currentRoute.key).toBe(route);
      expect(browser).toHaveBeenCalledTimes(1);
    } finally {
      f.close();
    }
  },
);
