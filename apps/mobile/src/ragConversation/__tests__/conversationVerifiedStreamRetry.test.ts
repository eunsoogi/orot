import { conversationReceiptProvider } from '../../aiFeatures/integration/conversationReceiptProvider';
import { gate } from '../../aiFeatures/integration/testSupport/appleVisitOpeningFixture';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationSessions } from '../conversationSessions';
import {
  candidate,
  verifiedConversationStreamFixture,
} from '../testSupport/verifiedConversationStreamFixture';

// The old transport ignores cancellation and resolves while a new send owns the same session.
test.each(
  apiKeyProviders.flatMap(descriptor =>
    [false, true].map(interrupt => ({ descriptor, interrupt })),
  ),
)(
  '$descriptor.displayName ignores late stream events during retry (interruption: $interrupt)',
  async ({ descriptor, interrupt }) => {
    const store = createConversationSessions();
    const old = verifiedConversationStreamFixture(descriptor, interrupt);
    const started = gate();
    const release = gate();
    const events: unknown[] = [];
    const session = () => store.getSnapshot().sessions[0]!;
    store.setDraft(1, 'Old question');
    const first = store.send(1, async (_q, _history, signal, observer) => {
      const provider = conversationReceiptProvider(
        old.provider,
        observer!.onProviderReceipt!,
      );
      for await (const result of provider.stream!({ messages: [] }, { signal }))
        events.push(result);
      // Even an already scheduled terminal callback must be harmless.
      observer!.onProviderReceipt!('response_started');
      return interrupt
        ? { status: 'failure', kind: 'provider_unavailable' }
        : { status: 'answer', answer: candidate, citations: [] };
    });
    let retry: Promise<void> | undefined;
    try {
      await old.opened.wait;
      store.cancel(1);
      store.setDraft(1, 'Replacement question');
      retry = store.send(1, async () => {
        started.open();
        await release.wait;
        return {
          status: 'answer',
          answer: 'Verified replacement',
          citations: [],
        };
      });
      await started.wait;
      const before = session();
      old.read.open();
      old.completed.open();
      await first;
      expect(session()).toEqual(before);
      release.open();
      await retry;
      expect(
        session()
          .messages.filter(m => m.role === 'assistant' && m.content)
          .map(m => m.content),
      ).toEqual(['Verified replacement']);
      expect(events).toEqual([]);
    } finally {
      old.read.open();
      old.completed.open();
      release.open();
      await Promise.all([first, retry]);
      store.dispose();
    }
  },
);
