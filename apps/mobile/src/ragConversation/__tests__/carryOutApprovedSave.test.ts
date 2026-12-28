import {
  carryOutApprovedSave,
  createApprovedSaveSession,
} from '../carryOutApprovedSave';
import { departingApp } from '../testSupport/departingApp';

function makeLease(options: { allowRenew?: boolean } = {}) {
  let released = 0;
  let renewed = 0;
  let committed = 0;
  let finished = 0;
  return {
    host: {
      release() {
        released += 1;
      },
      async renew() {
        renewed += 1;
        return options.allowRenew ?? true;
      },
      markCommitted() {
        committed += 1;
      },
      finish() {
        finished += 1;
      },
    },
    counts: () => ({ released, renewed, committed, finished }),
  };
}

describe('carryOutApprovedSave', () => {
  it('holds an approved save across leave/lock and writes once after return', async () => {
    const app = departingApp();
    const lease = makeLease();
    const controller = new AbortController();
    let stored = 0;
    let writesWhileAway = 0;
    let attempts = 0;
    app.leave();
    app.lock();
    const pending = carryOutApprovedSave<string>({
      execution: app.execution,
      lease: lease.host,
      signal: controller.signal,
      sameOwner: () => true,
      write: async fence => {
        attempts += 1;
        if (app.execution.currentPhase?.() !== 'active') writesWhileAway += 1;
        if (!fence()) return undefined;
        stored += 1;
        return 'entry-1';
      },
      readback: async fence =>
        stored === 1 && fence() ? 'entry-1' : undefined,
    });
    await Promise.resolve();
    expect(stored).toBe(0);
    expect(attempts).toBe(0);
    app.comeBack();
    const result = await pending;
    expect(result).toEqual({ status: 'committed', value: 'entry-1' });
    expect(stored).toBe(1);
    expect(writesWhileAway).toBe(0);
    expect(lease.counts().renewed).toBeGreaterThanOrEqual(1);
    expect(lease.counts().committed).toBe(1);
    expect(lease.counts().finished).toBe(1);
  });

  it('reads the stored entry before retrying after an error and never writes twice', async () => {
    const app = departingApp();
    const lease = makeLease();
    const controller = new AbortController();
    let stored = 0;
    let writeCalls = 0;
    let readbackCalls = 0;
    const pending = carryOutApprovedSave<string>({
      execution: app.execution,
      lease: lease.host,
      signal: controller.signal,
      sameOwner: () => true,
      write: async () => {
        writeCalls += 1;
        stored += 1;
        // Commit succeeded, then departure and an error happened before returning.
        app.leave();
        Promise.resolve().then(() => app.comeBack());
        throw new Error('post-commit transient failure');
      },
      readback: async fence => {
        readbackCalls += 1;
        return stored === 1 && fence() ? 'entry-1' : undefined;
      },
    });
    const result = await pending;
    expect(result).toEqual({ status: 'committed', value: 'entry-1' });
    expect(writeCalls).toBe(1);
    expect(stored).toBe(1);
    expect(readbackCalls).toBeGreaterThanOrEqual(1);
  });

  it('stops with nothing saved when cancelled or renewal is denied before writing', async () => {
    const app = departingApp();
    const denied = makeLease({ allowRenew: false });
    const controller = new AbortController();
    let stored = 0;
    app.leave();
    const pending = carryOutApprovedSave<string>({
      execution: app.execution,
      lease: denied.host,
      signal: controller.signal,
      sameOwner: () => true,
      write: async () => {
        stored += 1;
        return 'entry-1';
      },
      readback: async () => undefined,
    });
    await Promise.resolve();
    app.comeBack();
    await expect(pending).resolves.toEqual({ status: 'cancelled' });
    expect(stored).toBe(0);
  });

  it('confirms a committed entry after return even when stop arrives right after commit', async () => {
    const app = departingApp();
    const lease = makeLease({ allowRenew: false });
    const controller = new AbortController();
    let stored = 0;
    const session = createApprovedSaveSession<string>({
      execution: app.execution,
      lease: lease.host,
      signal: controller.signal,
      sameOwner: () => true,
      write: async fence => {
        if (!fence()) return undefined;
        stored += 1;
        app.leave();
        controller.abort();
        return 'entry-1';
      },
      readback: async fence =>
        stored === 1 && fence() ? 'entry-1' : undefined,
    });
    const written = await session.write();
    expect(written).toEqual({ status: 'committed', value: 'entry-1' });
    const confirmPromise = session.confirm();
    await Promise.resolve();
    app.comeBack();
    await expect(confirmPromise).resolves.toBe('entry-1');
    session.finish();
    expect(stored).toBe(1);
  });

  it('refuses immediately when ownership is lost while held', async () => {
    const app = departingApp();
    const lease = makeLease();
    const controller = new AbortController();
    let owned = true;
    let notifyLost = () => {};
    let stored = 0;
    app.leave();
    const pending = carryOutApprovedSave<string>({
      execution: app.execution,
      lease: lease.host,
      signal: controller.signal,
      sameOwner: () => owned,
      watchOwner: onLost => {
        notifyLost = onLost;
        return () => {};
      },
      write: async () => {
        stored += 1;
        return 'entry-1';
      },
      readback: async () => undefined,
    });
    await Promise.resolve();
    owned = false;
    notifyLost();
    await expect(pending).resolves.toEqual({ status: 'refused' });
    expect(stored).toBe(0);
  });
});
