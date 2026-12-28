import type { RecordRepository } from '@orot/storage';

const mockForeground = jest.fn<Promise<void>, [AbortSignal]>();
const mockOpen = jest.fn<Promise<RecordRepository>, []>();
jest.mock('../../src/assistantAppearance/appearanceLoadProtection', () => ({
  awaitProtectedForeground: (signal: AbortSignal) => mockForeground(signal),
}));
jest.mock('../../src/storage/secureDatabase', () => ({
  openLocalStorage: () => mockOpen(),
}));

import { prepareHomeFixture } from '../homeFixtureSetup';

const put = jest.fn(async () => undefined);
const records = {
  transaction: async (write: (writer: unknown) => Promise<void>) =>
    write({ put }),
} as unknown as RecordRepository;

async function prepare(signal = new AbortController().signal) {
  const states: string[] = [];
  await prepareHomeFixture(signal, state => states.push(state));
  return states;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockForeground.mockResolvedValue(undefined);
  mockOpen.mockResolvedValue(records);
});

test('storage opens only after the scene can admit a first install', async () => {
  let activate!: () => void;
  mockForeground.mockReturnValue(new Promise(resolve => (activate = resolve)));
  const states: string[] = [];
  const finished = prepareHomeFixture(new AbortController().signal, state =>
    states.push(state),
  );
  await Promise.resolve();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(states).toEqual(['loading; stage=foreground']);
  activate();
  await finished;
  expect(states).toEqual([
    'loading; stage=foreground',
    'loading; stage=storage-open',
    'loading; stage=health-seed',
    'ready',
  ]);
  expect(put).toHaveBeenCalledTimes(8);
});

test('a refused open names its step, code and error kind without the message', async () => {
  mockOpen.mockRejectedValue(
    new Error('Canonical database protection unavailable'),
  );
  expect((await prepare()).at(-1)).toMatch(
    /^failed; stage=storage-open; category=storage-open\/-\/PROTECTED_DATA_UNAVAILABLE\/-\/Error\/[0-9a-f]{8}$/,
  );
});

test('a failed seed keeps only the SQLite result and error kind', async () => {
  put.mockRejectedValueOnce(
    new TypeError('UNIQUE constraint failed: synthetic private text'),
  );
  expect((await prepare()).at(-1)).toBe(
    'failed; stage=health-seed; category=CONSTRAINT/TypeError',
  );
});

test('an unmounted probe neither opens storage nor reports again', async () => {
  const setup = new AbortController();
  mockForeground.mockImplementation(async () => setup.abort());
  expect(await prepare(setup.signal)).toEqual(['loading; stage=foreground']);
  expect(mockOpen).not.toHaveBeenCalled();
});
