import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  lockedPhone,
  type LockedPhone,
} from '../../aiFeatures/integration/testSupport/lockedPhone';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { saveMemoriesOfEveryKind } from '../testSupport/lockedSavedMemories';
import {
  all,
  denied,
  failed,
  withDetail,
} from '../testSupport/openedMemoryDetails';

function mockEntry(path: string) {
  return require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    path,
    { timers: true },
  );
}
jest.mock('../unifiedSavedMemories', () =>
  mockEntry('src/memory/unifiedSavedMemories'),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  mockEntry('src/memory/openSavedGeneratedReportReferences'),
);
jest.mock('../../generatedReports/readers', () =>
  mockEntry('src/generatedReports/readers'),
);

// Each case opens the app over a real database.
jest.setTimeout(60_000);

let file: Awaited<ReturnType<typeof saveMemoriesOfEveryKind>>;
beforeAll(async () => {
  file = await saveMemoriesOfEveryKind();
}, 120_000);
afterAll(() => file.remove());

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 200));
  });

/** The statements of one opening. The first opening also prepares the store. */
async function countReads(
  phone: LockedPhone,
  show: () => ReturnType<typeof render>,
  shown: () => Promise<void>,
) {
  let reads = 0;
  for (let open = 0; open < 2; open++) {
    phone.reads = 0;
    const view = await show();
    await shown();
    await settle();
    reads = phone.reads;
    await view.unmount();
  }
  return reads;
}
const lock = 'a lock and its unlock';
const departure = 'a departure and the return';

/** The first read belongs to the opened memory, the last to its original. */
const places = all.flatMap(name =>
  (['first', 'last'] as const).map(place => [name, place] as const),
);

test.each(places)(
  'the %s opens when its %s read fails only after the unlock or the return',
  (name, place) =>
    withDetail(file, name, async ({ phone, show, shown }) => {
      const reads = await countReads(phone, show, shown);
      for (const over of [[lock], [lock, lock], [departure]] as const) {
        phone.reads = 0;
        phone.overAtRead = place === 'first' ? 1 : reads;
        phone.over = [...over];
        const view = await show();
        await settle();
        expect(phone.over).toEqual([]);
        await shown();
        phone.reads = 0;
        await settle();
        expect(phone.reads).toBe(0);
        await view.unmount();
      }
    }),
);

test.each(all)(
  'the %s says that its read failed when it fails again without a lock',
  name =>
    withDetail(file, name, async ({ phone, show, shown }) => {
      const reads = await countReads(phone, show, shown);
      for (const at of [1, reads]) {
        phone.reads = 0;
        phone.overAtRead = at;
        phone.over = [lock];
        phone.failing = false;
        phone.onOver = () => {
          phone.failing = true;
        };
        const view = await show();
        await waitFor(() => expect(failed()).toBeTruthy());
        expect(denied()).toBeNull();
        expect(failed()!.props.accessibilityRole).toBe('alert');
        phone.reads = 0;
        await settle();
        expect(phone.reads).toBe(0);
        await view.unmount();
      }
    }),
);

test.each(all)('the closed %s reads nothing after the unlock', name =>
  withDetail(file, name, async ({ phone, show, shown }) => {
    const reads = await countReads(phone, show, shown);
    const listeners = phone.listeners();
    for (const at of [1, reads]) {
      const answer = phone.holdAnswer();
      phone.reads = 0;
      phone.overAtRead = at;
      phone.over = [lock];
      const view = await show();
      await settle();
      expect(phone.over).toEqual([]);
      expect(failed()).toBeNull();
      await view.unmount();
      phone.reads = 0;
      await act(async () => answer());
      await phone.comeBack();
      await phone.lock();
      await phone.unlock();
      await settle();
      expect(phone.reads).toBe(0);
      expect(phone.listeners()).toBe(listeners);
    }
  }),
);

test('a read that never ends after a lock starts again instead of failing', async () => {
  const phone = lockedPhone();
  jest.useFakeTimers();
  try {
    const text = 'Synthetic memory after the wait';
    const load = jest
      .fn()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce([
        {
          id: 'memory',
          text,
          kind: 'preference',
          createdAt: 1000,
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      ])
      .mockReturnValue(new Promise(() => {}));
    const view = await render(
      <SavedMemoryDetail memoryId="memory" load={load} />,
    );
    await phone.lock();
    await phone.unlock();
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(load).toHaveBeenCalledTimes(2);
    expect(failed()).toBeNull();
    expect(screen.getByText(text)).toBeTruthy();
    await view.unmount();

    // Without a lock the wait still ends with the failure text.
    load.mockClear();
    await render(<SavedMemoryDetail memoryId="memory" load={load} />);
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(failed()).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
    phone.restore();
  }
});
