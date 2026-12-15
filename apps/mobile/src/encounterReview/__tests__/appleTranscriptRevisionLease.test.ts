import {
  openAppleTranscriptRevisionLease,
  type AppleTranscriptReceipt,
  type AppleTranscriptRevisionPort,
} from '../appleTranscriptRevisionLease';
import { EncounterReviewController } from '../controller';

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(finish => {
    resolve = finish;
  });
  return { promise, resolve };
}

function fixture() {
  const source = 'synthetic-recording';
  const listeners = new Set<(operation: string) => void>();
  const active = new Set<string>();
  let generation = 'unlocked-1';
  let revision = 'transcript-1';
  let owner = 'original-handle';
  const receipt = (operation: string): AppleTranscriptReceipt => ({
    operation,
    source,
    owner,
    revision,
    protection: generation,
  });
  const matches = (claim: AppleTranscriptReceipt, checkRevision: boolean) => {
    const exact = receipt(claim.operation);
    return (
      active.has(claim.operation) &&
      claim.owner === exact.owner &&
      claim.protection === exact.protection &&
      (!checkRevision || claim.revision === exact.revision)
    );
  };
  const native: jest.Mocked<AppleTranscriptRevisionPort<string>> = {
    open: jest.fn(async (operation, requestedSource) => {
      if (requestedSource !== source) return null;
      active.add(operation);
      return receipt(operation);
    }),
    isCurrent: jest.fn(claim => matches(claim, true)),
    isProtectionCurrent: jest.fn(claim => matches(claim, false)),
    readPage: jest.fn(async (claim, index) =>
      index < 0
        ? null
        : {
            receipt: claim,
            page: 'synthetic page',
          },
    ),
    subscribeRetired: jest.fn(retire => {
      listeners.add(retire);
      return () => listeners.delete(retire);
    }),
    retire: jest.fn(operation => {
      active.delete(operation);
    }),
  };
  return {
    native,
    receipt,
    open(operation: string, controller = new AbortController()) {
      return openAppleTranscriptRevisionLease({
        native,
        operation,
        source,
        signal: controller.signal,
        operationCurrent: () => true,
      });
    },
    advanceProtection() {
      // The operation misses both lock and unlock event delivery.
      generation = 'unlocked-2';
    },
    replaceOwner() {
      owner = 'replacement-handle';
    },
    revise() {
      revision = 'transcript-2';
    },
    deliver(operation: string) {
      for (const listener of listeners) listener(operation);
    },
  };
}

test('a held page cannot return after lock and unlock without a delivered event', async () => {
  const host = fixture();
  const lease = (await host.open('first'))!;
  const result = deferred<{ receipt: AppleTranscriptReceipt; page: string }>();
  host.native.readPage.mockReturnValueOnce(result.promise);
  const page = lease.readPage(0);
  const original = host.receipt('first');

  host.advanceProtection();
  result.resolve({ receipt: original, page: 'obsolete page' });

  await expect(page).resolves.toBeUndefined();
  expect(lease.signal.aborted).toBe(true);
  const publish = jest.fn();
  lease.release(publish);
  expect(publish).not.toHaveBeenCalled();
  expect(host.native.retire).toHaveBeenCalledTimes(1);
});

test('a delayed page cannot rebind its operation to a current replacement receipt', async () => {
  const host = fixture();
  const lease = (await host.open('first'))!;
  const pending = deferred<{ receipt: AppleTranscriptReceipt; page: string }>();
  host.native.readPage.mockReturnValueOnce(pending.promise);
  const page = lease.readPage(0);
  const original = host.receipt('first');
  expect(host.native.readPage).toHaveBeenCalledWith(original, 0);

  host.advanceProtection();
  host.replaceOwner();
  host.revise();
  const replacement = host.receipt('first');
  expect(host.native.isCurrent(replacement)).toBe(true);
  // Even a current native reply for the same operation and recording cannot
  // substitute a new owner, revision or protection generation for the lease.
  pending.resolve({ receipt: replacement, page: 'replacement page' });

  await expect(page).resolves.toBeUndefined();
  expect(lease.receiptForModel()).toBeUndefined();
  expect(lease.release(() => 'presented')).toBeUndefined();
  expect(host.native.retire).toHaveBeenCalledWith('first');

  const fresh = (await host.open('fresh'))!;
  expect(fresh.receiptForModel()).toEqual(host.receipt('fresh'));
  await expect(fresh.readPage(0)).resolves.toBe('synthetic page');
});

test.each(['replaceOwner', 'revise'] as const)(
  '%s between a page and presentation denies the synchronous release',
  async invalidate => {
    const host = fixture();
    const lease = (await host.open('first'))!;
    await expect(lease.readPage(0)).resolves.toBe('synthetic page');
    host[invalidate]();
    const publish = jest.fn();
    expect(lease.release(publish)).toBeUndefined();
    expect(publish).not.toHaveBeenCalled();
    expect(lease.signal.aborted).toBe(true);
  },
);

test('a retired open and its queued notification cannot affect a fresh explicit attempt', async () => {
  const host = fixture();
  const pending = deferred<AppleTranscriptReceipt>();
  host.native.open.mockReturnValueOnce(pending.promise);
  const controller = new AbortController();
  const old = host.open('old', controller);
  controller.abort();
  await expect(old).resolves.toBeNull();

  const fresh = (await host.open('fresh'))!;
  pending.resolve(host.receipt('old'));
  host.deliver('old');

  await expect(fresh.readPage(0)).resolves.toBe('synthetic page');
  expect(fresh.matches('fresh', 'synthetic-recording')).toBe(true);
  expect(fresh.matches('old', 'synthetic-recording')).toBe(false);
  expect(fresh.release(() => 'presented')).toBe('presented');
  expect(host.native.retire).toHaveBeenCalledTimes(1);
  expect(host.native.retire).toHaveBeenCalledWith('old');
});

test('a held page settles on retirement even while the native reply is outstanding', async () => {
  const host = fixture();
  const lease = (await host.open('first'))!;
  const pending = deferred<null>();
  host.native.readPage.mockReturnValueOnce(pending.promise);
  const page = lease.readPage(0);
  host.deliver('first');
  await expect(page).resolves.toBeUndefined();
  pending.resolve(null);
  expect(lease.signal.aborted).toBe(true);
});

test('a mismatched receipt retires the operation despite a positive current check', async () => {
  const host = fixture();
  const lease = (await host.open('first'))!;
  host.native.readPage.mockResolvedValueOnce({
    receipt: host.receipt('other'),
    page: 'wrong operation',
  });
  await expect(lease.readPage(0)).resolves.toBeUndefined();
  expect(lease.signal.aborted).toBe(true);
});

test('an absent bridge or unknown current receipt prevents release', async () => {
  const host = fixture();
  await expect(
    openAppleTranscriptRevisionLease({
      native: null,
      operation: 'first',
      source: 'synthetic-recording',
      signal: new AbortController().signal,
      operationCurrent: () => true,
    }),
  ).resolves.toBeNull();
  host.native.isCurrent.mockImplementationOnce(() => {
    throw new Error('bridge unavailable');
  });
  await expect(host.open('second')).resolves.toBeNull();
  expect(host.native.retire).toHaveBeenCalledWith('second');
});

test('controller drops a pending response when the owner retires before publication', async () => {
  const host = fixture();
  const lease = (await host.open('review'))!;
  const publish = jest.fn();
  const controller = new EncounterReviewController(
    'synthetic-recording',
    {
      restore: async () => ({ status: 'idle' }),
      decide: async () => ({ status: 'unavailable' }),
      async start() {
        const result = {
          status: 'pending' as const,
          pending: {
            threadId: 'synthetic-thread',
            sourceId: 'synthetic-recording',
            segments: [],
            conflicts: [],
            candidates: [],
          },
          retireSignal: lease.signal,
          protectedReceipt: { confirm: lease.confirm, retire: lease.dispose },
        };
        host.replaceOwner();
        return result;
      },
    },
    publish,
  );
  await controller.start({ authorize: async () => 'renewal_required' });
  expect(controller.state.status).toBe('unavailable');
  expect(publish.mock.calls.map(([state]) => state.status)).toEqual([
    'running',
    'unavailable',
  ]);
});
