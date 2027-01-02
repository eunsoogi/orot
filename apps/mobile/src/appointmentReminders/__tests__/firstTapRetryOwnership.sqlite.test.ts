import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { readCommittedReply } from '../../replyNotifications/readCommittedReply';
import { createReplyOpen } from '../../replyNotifications/replyOpen';
import { createReplyDestination } from '../../replyNotifications/replyDestination';
import {
  at,
  heldTap,
  host,
  model,
  settle,
} from '../testSupport/firstTapRetryHost';

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').missingAccessibilityKeychainMock(),
);

/* The first live tap of a Daily Summary reminder has no owner in its entry,
 * but resolving it records the shown lease before the History read is held.
 * Its one automatic retry is bound to that exact lease: never to a newer
 * version, another durable Conversation its selection attached, or a row a
 * reply notification opened. Synthetic SQLite rows; no model runs. */

test('a first tap bound to A v0 never retries A after its lease moves to v2', async () => {
  const h = await host();
  const { d, selection, loading } = await heldTap(h);
  try {
    expect(d.owner()).toMatchObject({ id: h.a.id, version: h.a.version });
    // Simulate a distinct, newer durable lease while the first tap is held.
    await h.f.database.execute(
      'UPDATE conversation_artifact_sessions SET version = ? WHERE id = ?',
      [h.a.version + 2, h.a.id],
    );
    const before = await h.tables();
    const reads = h.display.mock.calls.length;
    h.display.mockRejectedValueOnce(new Error('Synthetic v2 read failure'));
    selection.resolve({ ...h.a, version: h.a.version + 2, model } as never);
    await loading;
    await settle();
    // Only the refresh read itself; no automatic Retry of the newer lease.
    expect(h.display.mock.calls.length - reads).toBe(1);
    expect(h.retries).toEqual([]);
    expect([d.claim, d.ack].map(f => f.mock.calls.length)).toEqual([0, 0]);
    expect(await h.tables()).toBe(before);
  } finally {
    d.close();
    h.close();
  }
});

test('a first tap for A never retries another Conversation X its selection attached', async () => {
  const h = await host();
  // Another durable Conversation, under another saved model.
  const modelX = { providerId: 'synthetic', modelId: 'x' };
  const x = await h.f.storage.continuousSession(
    modelX,
    'synthetic-x',
    at,
    new AbortController().signal,
  );
  const { d, selection, loading } = await heldTap(h);
  try {
    const before = await h.tables();
    const reads = h.display.mock.calls.length;
    h.display.mockRejectedValueOnce(new Error('Synthetic X read failure'));
    selection.resolve({ ...x, model: modelX } as never);
    await loading;
    await settle();
    const { activeId } = h.store.getSnapshot();
    expect(h.f.options.retention.activeLease(activeId)?.id).toBe(x.id);
    // X is read once and never retried; nothing runs for A through it.
    expect(h.display.mock.calls.slice(reads).map(call => call[0])).toEqual([
      x.id,
    ]);
    expect(h.retries).toEqual([]);
    expect([d.claim, d.ack].map(f => f.mock.calls.length)).toEqual([0, 0]);
    expect(await h.tables()).toBe(before);
  } finally {
    d.close();
    h.close();
  }
});

test.each([false, true])(
  'a held first tap never retries a row a reply notification opened (shown %s)',
  async shown => {
    const h = await host(false);
    const c = await h.durable('synthetic-c', {
      providerId: 'synthetic',
      modelId: 'c',
    });
    expect(c.id).not.toBe(h.a.id);
    const { d, selection, loading } = await heldTap(h);
    try {
      // The reply's own single retry fails too, so C keeps its failure.
      h.display.mockRejectedValueOnce(new Error('Synthetic C read failure'));
      h.display.mockRejectedValueOnce(new Error('Synthetic C retry failure'));
      const id = `${c.id}-answer`;
      await createReplyDestination({
        open: createReplyOpen({
          sessions: h.store,
          retention: h.f.options.retention,
          controller: createNavigationController<AppNavigationRoute>('root'),
          confirm: async () => 'approved',
          canEnter: () => true,
          read: identity => readCommittedReply(h.f.storage, identity),
        }),
        consume: async () => ({
          requestId: id,
          sessionId: c.id,
          messageId: id,
          sessionVersion: String(c.version),
        }),
        acknowledge: async () => {},
        unavailable: jest.fn(),
      })();
      const row = h.store
        .getSnapshot()
        .sessions.find(
          s => h.f.options.retention.activeLease(s.id)?.id === c.id,
        );
      expect(row?.restoreFailed).toBe(true);
      if (shown) h.store.select(row!.id);
      await settle();
      // Only the reply's own retry of C ran; the Daily watch adds none.
      expect(h.retries).toEqual([row!.id]);
      expect([d.claim, d.ack].map(f => f.mock.calls.length)).toEqual([0, 0]);
    } finally {
      d.close();
      selection.reject(new Error('Synthetic end of the held selection'));
      await loading;
      h.close();
    }
  },
);

test('control: the first read of the row its own root selection attached is retried once', async () => {
  const h = await host(false);
  const { d, selection, loading } = await heldTap(h);
  try {
    h.display.mockRejectedValueOnce(new Error('Synthetic first read failure'));
    selection.resolve({ ...h.a, model } as never);
    await loading;
    await settle();
    expect(h.display.mock.calls.map(call => call[0])).toEqual([h.a.id, h.a.id]);
    expect(h.lookup).toHaveBeenCalledTimes(1);
  } finally {
    d.close();
    h.close();
  }
});
