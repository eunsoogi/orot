import { conversationCaptureFixture } from '../testSupport/conversationCaptureFixture';
import { createConversationRetentionBridge } from '../conversationRetentionBridge';
import { fingerprint } from '../evidenceUtils';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';

test.each([1, 2])(
  'a failed source root read %s can retry the same accepted answer without regenerating',
  async failedRead => {
    const f = await conversationCaptureFixture();
    let sequence = 0;
    const retention = createConversationSessionRetention({
      openStorage: async () => f.storage,
      createId: () => `retry-${++sequence}`,
      now: () => '2026-12-28T00:00:00.000Z',
    });
    const store = createConversationSessions({ retention });
    try {
      let capturing = false;
      let rootReads = 0;
      const fail = jest.fn();
      const transaction = f.database.transaction.bind(f.database);
      const finalRead = jest
        .spyOn(f.database, 'transaction')
        .mockImplementation(operation =>
          transaction(async tx => {
            const execute = tx.execute.bind(tx);
            tx.execute = async (query, bindings) => {
              if (
                capturing &&
                query.includes(
                  'SELECT a.id, a.session_id, a.created_at, a.result_json',
                ) &&
                bindings?.[0] === f.saved.id &&
                ++rootReads === failedRead
              ) {
                fail();
                throw new Error('synthetic SQL read failure');
              }
              return execute(query, bindings);
            };
            return operation(tx);
          }),
        );
      const sender = jest.fn(async (_q, _history, signal, observer) => {
        const bridge = createConversationRetentionBridge({
          observer,
          registry: f.registry,
          question: 'question',
          providerId: 'provider',
          modelId: 'model',
          signal: signal!,
        });
        bridge.onValidatedEvidence([f.alias]);
        // Fail the requested exact parent root read, either initial or final.
        capturing = true;
        try {
          return (
            await bridge.finish({
              status: 'answer',
              answer: 'accepted answer',
              citations: [f.alias],
            })
          ).outcome;
        } finally {
          capturing = false;
        }
      });
      store.setDraft(1, 'question');
      await store.send(1, sender);
      expect(rootReads).toBe(failedRead);
      expect(fail).toHaveBeenCalledTimes(1);
      expect(store.getSnapshot().sessions[0]?.unsavedCount).toBe(1);
      expect(await f.storage.read('retry-2')).toBeNull();
      finalRead.mockRestore();
      await store.retrySave(1);
      const saved = await f.storage.read('retry-2');
      expect(saved?.answer).toBe('accepted answer');
      expect(saved?.sources).toEqual([
        {
          kind: 'generated_conversation',
          reference: f.original,
          id: f.saved.id,
          revision: fingerprint(f.saved),
        },
      ]);
      expect(saved?.citations).toEqual([f.original]);
      expect(store.getSnapshot().sessions[0]?.unsavedCount).toBe(0);
      expect(sender).toHaveBeenCalledTimes(1);
      expect(fingerprint(await f.storage.read(f.saved.id))).toBe(
        fingerprint(f.saved),
      );
    } finally {
      jest.restoreAllMocks();
      store.dispose();
      f.close();
    }
  },
);
