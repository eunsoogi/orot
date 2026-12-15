import { optionalNativeModule } from '../../native/requireNativeModule';
import { openLocalStorage } from '../../storage/secureDatabase';
import { consent } from '../__fixtures__/sqliteReview';
import { fixture, harness } from '../__fixtures__/longReviewHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

test('a native lock and unlock missed by JS retires held local page generation', async () => {
  const started = gate();
  const model = gate();
  const f = await harness(9, 'local', undefined, async () => {
    started.release();
    await model.wait;
  });
  const pending = f.controller.start(consent);
  try {
    await started.wait;
    // The availability Boolean and JS subscription never report the lock. Only
    // the app-owned native generation records the protected-data transition.
    f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
    model.release();
    await pending;
    expect(f.controller.state.status).toBe('unavailable');
    expect(f.controller.state.pending).toBeUndefined();
    expect(f.controller.state.candidates).toEqual([]);
    expect(f.calls()).toBe(1);
    expect(await fixture.rows()).toEqual([]);
  } finally {
    model.release();
    await pending;
    f.controller.dispose();
  }
});

test('the legacy Boolean cannot authorize the local page route without a native generation', async () => {
  const f = await harness();
  try {
    f.setProtectionGeneration(null);
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('unavailable');
    expect(f.calls()).toBe(0);
    expect(await fixture.rows()).toEqual([]);
    f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');
    expect(f.calls()).toBe(2);
    expect(await fixture.rows()).toEqual([]);
  } finally {
    f.controller.dispose();
  }
});

test('missed native revocation also prevents saving a previously presented exact review', async () => {
  const f = await harness();
  try {
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');
    const displayed = f.controller.state.pending;
    f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
    await f.controller.decide('approve');
    expect(f.controller.state.approvalRetired).toBe(true);
    expect(f.controller.state.pending).toBe(displayed);
    expect(await fixture.rows()).toEqual([]);
    expect(f.calls()).toBe(2);
  } finally {
    f.controller.dispose();
  }
});

test('a gesture after missed native revocation cannot repaint the published Apple review', async () => {
  const f = await harness();
  try {
    await f.controller.start(consent);
    const shown = f.controller.state.pending!;
    const [candidate] = shown.candidates;
    // Establish that the same displayed snapshot accepts a gesture before its lease changes.
    f.controller.toggle(candidate!.id, shown);
    expect(f.controller.state.selected).not.toContain(candidate!.id);

    f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
    f.controller.edit(candidate!.id, 'text', 'Synthetic late edit', shown);
    expect(f.controller.state.approvalRetired).toBe(true);
    expect(f.controller.state.pending).toBe(shown);
    expect(f.controller.state.candidates).toEqual(shown.candidates);
    expect(f.controller.state.selected).not.toContain(candidate!.id);
    expect(f.calls()).toBe(2);
    expect(await fixture.rows()).toEqual([]);
  } finally {
    f.controller.dispose();
  }
});

test('missed native revocation during storage open prevents saving an approved Apple review', async () => {
  const f = await harness();
  try {
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');
    jest.mocked(openLocalStorage).mockImplementationOnce(async () => {
      f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
      return f.repository;
    });
    await f.controller.decide('approve');
    expect(f.controller.state.status).toBe('unavailable');
    expect(f.controller.state.pending).toBeUndefined();
    expect(await fixture.rows()).toEqual([]);
  } finally {
    f.controller.dispose();
  }
});

test('missed native revocation inside the save transaction rolls back an approved Apple review', async () => {
  const f = await harness();
  try {
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');
    const runTransaction = f.repository.transaction.bind(f.repository);
    jest.mocked(openLocalStorage).mockResolvedValueOnce(f.repository);
    jest.spyOn(f.repository, 'transaction').mockImplementationOnce(work =>
      runTransaction((writer, sql) =>
        work(
          {
            ...writer,
            putSyncCheckpoint: async checkpoint => {
              await writer.putSyncCheckpoint(checkpoint);
              f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
            },
          },
          sql,
        ),
      ),
    );
    await f.controller.decide('approve');
    expect(f.controller.state.status).toBe('unavailable');
    expect(f.controller.state.pending).toBeUndefined();
    expect(await fixture.rows()).toEqual([]);
  } finally {
    f.controller.dispose();
  }
});

test('fresh Apple review after foreground return saves when isCurrent fails inside an active SQLite transaction', async () => {
  const f = await harness();
  try {
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');
    const stalePending = f.controller.state.pending!;
    const replies = await Promise.all(
      f.ordinaryGenerate.mock.results.map(result => {
        if (result.type !== 'return') throw new Error('Expected model reply.');
        return result.value;
      }),
    );

    // A changed native epoch retires approval without discarding the review.
    f.setProtectionGeneration('2686cef9-2adf-48e6-b055-c2a1777ba952');
    await f.controller.decide('approve', stalePending);
    expect(f.controller.state.approvalRetired).toBe(true);
    expect(f.controller.state.pending).toBe(stalePending);
    expect(await fixture.rows()).toEqual([]);

    // Start a fresh review under the new foreground protection epoch.
    replies.forEach(reply => {
      f.ordinaryGenerate.mockResolvedValueOnce(reply);
    });
    await f.controller.start(consent);
    expect(f.controller.state.status).toBe('pending');

    // Mirror CanonicalLocalOwnership::withProtectedReadFence, which rejects nested
    // BEGIN IMMEDIATE while repository.transaction holds an open SQLite write transaction.
    let inTransaction = false;
    const bridge = optionalNativeModule<{
      isCurrent: (claim: { operation: string; protection: string }) => boolean;
      isProtectionCurrent: (claim: {
        operation: string;
        protection: string;
      }) => boolean;
    }>('OrotAppleTranscriptPages')!;
    const originalIsCurrent = bridge.isCurrent;
    const protectionSpy = jest.spyOn(bridge, 'isProtectionCurrent');
    bridge.isCurrent = claim => !inTransaction && originalIsCurrent(claim);
    const runTransaction = f.repository.transaction.bind(f.repository);
    jest.mocked(openLocalStorage).mockResolvedValueOnce(f.repository);
    jest
      .spyOn(f.repository, 'transaction')
      .mockImplementationOnce(async work => {
        inTransaction = true;
        try {
          return await runTransaction(work);
        } finally {
          inTransaction = false;
        }
      });

    await f.controller.decide('approve');
    expect(f.controller.state.status).toBe('saved');
    expect(protectionSpy).toHaveBeenCalled();
    expect(await fixture.rows()).toHaveLength(1);
  } finally {
    f.controller.dispose();
  }
});
