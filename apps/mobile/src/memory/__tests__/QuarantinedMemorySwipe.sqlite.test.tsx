import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/memoryDatabase';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, PanResponder, Platform } from 'react-native';
import { readHistoricalSavedMemory } from '../../storage/readHistoricalSavedMemory';
import { SavedMemoryBrowser } from '../SavedMemoryBrowser';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';
import {
  historicalMemoryFixture,
  resetHistoricalProtectionMock,
} from '../testSupport/historicalMemoryFixture';

jest.mock('@orot/agent-memory', () => ({
  ...jest.requireActual('@orot/agent-memory'),
  createAgentMemory: jest.fn(() => {
    throw new Error('Historical read must not open a model engine.');
  }),
}));
beforeEach(resetHistoricalProtectionMock);

test('confirmed common deletion retires the visible quarantined projection and erases its text', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const f = await historicalMemoryFixture(true);
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const load = () => readSavedLocalMemoryDatabase(f.guarded, () => true);
    const [row] = await load();
    expect(row).toMatchObject({
      id: f.id,
      unavailableReason: 'unverifiable_parent',
    });
    expect(await readHistoricalSavedMemory(f.id)).toMatchObject({ id: f.id });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const pan = jest.spyOn(PanResponder, 'create');
    view = await render(
      <SavedMemoryBrowser
        load={load}
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
      />,
    );
    await screen.findByTestId('saved-memory-swipe-' + f.id);
    const handlers = pan.mock.calls.at(-1)![0];
    type Release = NonNullable<typeof handlers.onPanResponderRelease>;
    const event = {} as Parameters<Release>[0];
    const gesture = {
      dx: -92,
      dy: 1,
      numberActiveTouches: 1,
    } as Parameters<Release>[1];
    await act(() => {
      handlers.onPanResponderGrant?.(event, gesture);
      handlers.onPanResponderMove?.(event, gesture);
      handlers.onPanResponderRelease?.(event, gesture);
    });
    expect(alert).not.toHaveBeenCalled();
    await fireEvent.press(
      await screen.findByTestId('saved-memory-delete-' + f.id),
    );
    expect((await load()).map(item => item.id)).toContain(f.id);
    const [title, , buttons] = alert.mock.calls.at(-1) ?? [];
    expect(title).toBe('기억 삭제');
    await act(async () => {
      buttons?.find(button => button.style === 'destructive')?.onPress?.();
    });
    await waitFor(() =>
      expect(screen.queryByTestId('saved-memory-entry-' + f.id)).toBeNull(),
    );
    expect(await load()).toEqual([]);
    expect(await readHistoricalSavedMemory(f.id)).toBeNull();
    // Only a mark without content stays, so that the memory cannot come back.
    const [stored] = (
      await f.db.execute(
        'SELECT record_json FROM agent_memory_records WHERE id=?',
        [f.id],
      )
    ).rows;
    expect(JSON.parse(String(stored?.record_json))).toMatchObject({
      id: f.id,
      text: '',
      vector: [],
    });
    expect(stored?.record_json).not.toContain(f.retained.text);
    expect(
      (
        await f.db.execute(
          'SELECT source_id FROM agent_memory_removed_sources WHERE source_id=?',
          [f.id],
        )
      ).rows,
    ).toEqual([]);
  } finally {
    await view?.unmount();
    f.close();
    jest.restoreAllMocks();
  }
});
