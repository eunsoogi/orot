import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/localE5Backend';
import '../../../test-support/mocks/ownedRepositories';
import '../../../test-support/mocks/typedDeviceKeychain';
import '../testSupport/mockLookupStorage';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { saveMemoriesOfEveryKind } from '../testSupport/lockedSavedMemories';
import {
  all,
  denied,
  failed,
  recent,
  reports,
  text,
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

const tree = () => JSON.stringify(screen.toJSON());
const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 200));
  });
test.each(all)('the %s waits for the unlock and then opens', name =>
  withDetail(file, name, async ({ phone, show, body, shown }) => {
    for (const refusing of [false, true]) {
      phone.refusing = refusing;
      await phone.lock();
      phone.reads = 0;
      const view = await show();
      await settle();
      expect(phone.reads).toBe(0);
      expect(body()).toBeUndefined();
      expect(denied()).toBeNull();
      expect(failed()).toBeNull();
      expect(text('savedMemory.loading')).toBeTruthy();
      await phone.unlock();
      await shown();

      // What is shown stays, whatever the device does.
      await settle();
      const before = tree();
      phone.reads = 0;
      await phone.comeBack();
      await phone.lock();
      expect(tree()).toBe(before);
      await phone.unlock();
      await settle();
      expect(tree()).toBe(before);
      expect(phone.reads).toBe(0);
      await view.unmount();
    }
  }),
);

test.each(all)('a lock during a read of the %s is no answer about it', name =>
  withDetail(file, name, async ({ phone, show, body, shown }) => {
    // The first opening also prepares the store, so the second one counts.
    let reads = 0;
    for (let open = 0; open < 2; open++) {
      phone.reads = 0;
      const whole = await show();
      await shown();
      await settle();
      reads = phone.reads;
      await whole.unmount();
    }
    phone.refusing = true;
    // The first read, one in the middle and the last one.
    for (const at of [1, Math.ceil(reads / 2), reads]) {
      phone.reads = 0;
      phone.lockAtRead = at;
      const view = await show();
      await settle();
      expect(phone.lockAtRead).toBeUndefined();
      expect(body()).toBeUndefined();
      expect(denied()).toBeNull();
      expect(failed()).toBeNull();
      await phone.unlock();
      await shown();
      await view.unmount();
    }
  }),
);

test.each(all)('the %s says that a read failed and opens later', name =>
  withDetail(file, name, async ({ phone, show, body, shown }) => {
    phone.failing = true;
    const first = await show();
    await waitFor(() => expect(failed()).toBeTruthy());
    expect(denied()).toBeNull();
    expect(body()).toBeUndefined();
    phone.failing = false;
    await fireEvent.press(screen.getByText(t('savedMemory.retry')));
    await shown();
    await first.unmount();

    phone.failing = true;
    const second = await show();
    await waitFor(() => expect(failed()).toBeTruthy());
    phone.failing = false;
    await phone.comeBack();
    await shown();
    await second.unmount();

    phone.failing = true;
    const third = await show();
    await waitFor(() => expect(failed()).toBeTruthy());
    await third.unmount();
    phone.failing = false;
    await show();
    await shown();
  }),
);

test.each(all)('the deleted %s is still not found after an unlock', name =>
  withDetail(file, name, async ({ phone, show, memory, body, remove }) => {
    await phone.lock();
    await show();
    await settle();
    expect(denied()).toBeNull();
    await remove(memory);
    await phone.unlock();
    await waitFor(() => expect(denied()).toBeTruthy());
    expect(body()).toBeUndefined();
    expect(failed()).toBeNull();
  }),
);

test.each(recent)('the changed %s never opens after an unlock', name =>
  withDetail(file, name, async ({ phone, show, memory, body, replace }) => {
    await phone.lock();
    await show();
    await settle();
    await replace(memory);
    await phone.unlock();
    await waitFor(() => expect(text('savedMemory.notFound')).toBeTruthy());
    expect(body()).toBeUndefined();
    expect(screen.queryByText(/Synthetic replacement/u)).toBeNull();
  }),
);

test('the report list above names every kind of saved report', () => {
  expect(reports).toHaveLength(6);
});
