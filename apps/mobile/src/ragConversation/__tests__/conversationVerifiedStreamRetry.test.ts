import { pairRows } from '../../../test-support/pairRows';
import { createElement } from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { Transcript } from '../testSupport/VerifiedStreamTranscript';
import { conversationReceiptProvider } from '../../aiFeatures/integration/conversationReceiptProvider';
import { gate } from '../../aiFeatures/integration/testSupport/appleVisitOpeningFixture';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationSessions } from '../conversationSessions';
import {
  candidate,
  partial,
  verifiedConversationStreamFixture,
} from '../testSupport/verifiedConversationStreamFixture';

// The old transport ignores cancellation and resolves while a new send owns the same session.
test.each(
  pairRows(apiKeyProviders, [false, true]).map(([descriptor, interrupt]) => ({
    descriptor,
    interrupt,
  })),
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
      observer!.onTaskStreamEvent!({ type: 'text_delta', text: partial });
      observer!.onTaskStreamEvent!({ type: 'text_snapshot', text: candidate });
      return interrupt
        ? { status: 'failure', kind: 'provider_unavailable' }
        : { status: 'answer', answer: candidate, citations: [] };
    });
    let retry: Promise<void> | undefined;
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await old.opened.wait;
      store.cancel(1);
      store.setDraft(1, 'Replacement question');
      retry = store.send(1, async (_q, _h, _s, observer) => {
        observer!.onProviderReceipt!('response_started');
        started.open();
        await release.wait;
        return {
          status: 'answer',
          answer: 'Verified replacement',
          citations: [],
        };
      });
      await started.wait;
      view = await render(createElement(Transcript, { store }));
      const waiting = () => {
        expect(session().busy).toBe(true);
        expect(screen.getByText('Replacement question')).toBeVisible();
        expect(
          screen.getAllByTestId('rag-conversation-activity-bubble', {
            includeHiddenElements: true,
          }),
        ).toHaveLength(1);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText('Verified replacement')).toBeNull();
        for (const marker of [partial, candidate])
          expect(JSON.stringify(view?.toJSON())).not.toContain(marker);
      };
      waiting();
      const before = session();
      // Capture transient store updates too, even if React batches them into one paint.
      const changes: ReturnType<typeof session>[] = [];
      const unsubscribe = store.subscribe(() => changes.push(session()));
      try {
        await act(async () => {
          old.read.open();
          old.completed.open();
          await first;
        });
      } finally {
        unsubscribe();
      }
      for (const change of changes) expect(change).toEqual(before);
      waiting();
      expect(session()).toEqual(before);
      await act(async () => {
        release.open();
        await retry;
      });
      expect(session().busy).toBe(false);
      expect(
        screen.queryByTestId('rag-conversation-activity-bubble', {
          includeHiddenElements: true,
        }),
      ).toBeNull();
      expect(screen.getAllByText('Verified replacement')).toHaveLength(1);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(
        session()
          .messages.filter(m => m.role === 'assistant' && m.content)
          .map(m => m.content),
      ).toEqual(['Verified replacement']);
      expect(events).toEqual([]);
    } finally {
      await view?.unmount();
      old.read.open();
      old.completed.open();
      release.open();
      await Promise.all([first, retry]);
      store.dispose();
    }
  },
);
