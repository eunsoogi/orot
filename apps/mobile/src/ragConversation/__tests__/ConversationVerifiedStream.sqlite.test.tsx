import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  candidate,
  partial,
  verifiedConversationStreamFixture,
} from '../testSupport/verifiedConversationStreamFixture';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { conversationReceiptProvider } from '../../aiFeatures/integration/conversationReceiptProvider';
import { conversationStreamObservers } from '../../aiFeatures/integration/conversationStreamObservers';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { Transcript } from '../testSupport/VerifiedStreamTranscript';
import { createConversationSessions } from '../conversationSessions';
import { providerFailureKind, type RagConversationOutcome } from '../outcome';
import { SeparatedConversationActivity } from '../ConversationWorkspaceContext';

const question = 'Synthetic question';

const cases = [
  'verified',
  'validation_failed',
  'stale_evidence',
  'interrupted',
  'no_evidence',
  'insufficient',
  'cancelled',
  'consent_revoked',
] as const;

test.each(
  apiKeyProviders.flatMap(descriptor =>
    cases.map(terminal => ({ descriptor, terminal })),
  ),
)(
  '$descriptor.displayName keeps candidates private through $terminal',
  async ({ descriptor, terminal }) => {
    const f = await healthContextFixture();
    const storage = createConversationArtifactStorage(f.database);
    const source = f.saved.sources[0]!;
    let sequence = 0;
    const retention = createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `stream-turn-${++sequence}`,
      now: () => '2026-12-01T00:00:00.000Z',
    });
    const store = createConversationSessions({ retention });
    const { provider, opened, read, completed, validate } =
      verifiedConversationStreamFixture(descriptor, terminal === 'interrupted');
    let markAccepted: (() => void) | undefined;
    let work: Promise<void> | undefined;
    let view: Awaited<ReturnType<typeof render>> | undefined;
    const original = () => store.getSnapshot().sessions.find(s => s.id === 1)!;
    const receipt = () => screen.getByTestId('conversation-message-receipt');
    const waiting = (hidden = false) =>
      screen.queryByTestId('rag-conversation-activity-bubble', {
        includeHiddenElements: hidden,
      });
    const onOpenSource = jest.fn();
    const citation = /^rag-conversation-message-.*-citation-\d+$/;
    const noBody = async () => {
      expect(
        screen.queryAllByTestId(citation, { includeHiddenElements: true }),
      ).toHaveLength(0);
      for (const unverified of [partial, candidate]) {
        expect(
          screen.queryByText(unverified, { includeHiddenElements: true }),
        ).toBeNull();
        expect(JSON.stringify(view?.toJSON())).not.toContain(unverified);
        expect(JSON.stringify(original())).not.toContain(unverified);
      }
      expect(await storage.read('stream-turn-2')).toBeNull();
    };
    try {
      view = await render(
        <SeparatedConversationActivity.Provider value={terminal === 'verified'}>
          <Transcript store={store} onOpenSource={onOpenSource} />
        </SeparatedConversationActivity.Provider>,
      );
      await act(async () => {
        store.setDraft(1, question);
        work = store.send(1, async (_question, _history, signal, observer) => {
          const registry = new LocalEvidenceReferenceRegistry();
          const { onTaskStreamEvent } = conversationStreamObservers(
            observer,
            false,
            registry,
            { providerId: descriptor.id, modelId: 'synthetic' },
          );
          const model = conversationReceiptProvider(
            provider,
            observer?.onProviderReceipt,
          );
          markAccepted = () => observer?.onProviderReceipt?.('accepted');
          onTaskStreamEvent?.({ type: 'started' });
          for await (const result of model.stream!(
            { messages: [] },
            { signal },
          )) {
            if (!result.ok)
              return {
                status: 'failure',
                kind: providerFailureKind(result.error.code) ?? 'unavailable',
              };
            if (result.value.type === 'text_delta')
              onTaskStreamEvent?.(result.value);
            if (result.value.type === 'completed') {
              onTaskStreamEvent?.({
                type: 'text_snapshot',
                text: result.value.response.text,
              });
            }
          }
          await validate.wait;
          if (terminal === 'verified' || terminal === 'cancelled') {
            const outcome = {
              status: 'answer',
              answer: candidate,
              citations: [source.reference],
            } as const;
            if (!signal!.aborted)
              await observer!.onRetentionCandidate!(
                {
                  question,
                  answer: outcome.answer,
                  citations: outcome.citations,
                  providerId: descriptor.id,
                  modelId: 'synthetic',
                  sources: [source],
                },
                signal!,
              );
            // Simulate a producer resolving after the original request was stopped.
            return outcome;
          }
          if (terminal === 'no_evidence')
            return { status: 'no_evidence' } satisfies RagConversationOutcome;
          if (terminal === 'insufficient')
            return { status: 'insufficient' } satisfies RagConversationOutcome;
          const failures = {
            consent_revoked: 'consent_required',
            validation_failed: 'validation_failed',
            stale_evidence: 'stale_evidence',
          } as const;
          return {
            status: 'failure',
            kind:
              terminal === 'interrupted'
                ? 'provider_unavailable'
                : failures[terminal],
          };
        });
      });
      await act(async () => Promise.race([opened.wait, work]));
      expect(receipt()).toHaveTextContent(/전송 중/);
      expect(waiting(true)).toBeNull();
      await act(async () => markAccepted?.());
      expect(receipt()).toHaveTextContent(/보냄/);
      expect(waiting(true)).toBeNull();

      await act(async () => read.open());
      expect(receipt()).toHaveTextContent(/읽음/);
      expect(waiting(true)).not.toBeNull();
      expect(waiting()).toBeNull();
      await noBody();

      await act(async () => completed.open());
      if (terminal !== 'interrupted') expect(waiting(true)).not.toBeNull();
      expect(original().requestActivity?.stage).not.toBe('streaming');
      await noBody();

      if (terminal === 'cancelled') {
        await act(async () => {
          store.setDraft(1, 'Newer draft');
          store.cancel(1);
        });
      }
      if (terminal === 'verified') {
        await act(async () => store.create());
        expect(screen.queryByText(candidate)).toBeNull();
      }
      await act(async () => {
        validate.open();
        await work;
      });
      expect(waiting(true)).toBeNull();
      if (terminal === 'verified') {
        expect(screen.queryByText(candidate)).toBeNull();
        await act(async () => store.select(1));
        expect(screen.getAllByText(candidate)).toHaveLength(1);
        // Exactly one actionable source belongs to the validated answer.
        const sources = screen.getAllByTestId(citation, {
          includeHiddenElements: true,
        });
        expect(sources).toHaveLength(1);
        expect(sources[0]).toBeVisible();
        await fireEvent.press(sources[0]!);
        expect(onOpenSource).toHaveBeenCalledTimes(1);
        expect(onOpenSource.mock.calls[0]?.[0]).toEqual(source.reference);
        expect(original().messages.filter(m => m.role === 'assistant')).toEqual(
          [
            expect.objectContaining({
              content: candidate,
              citations: [source.reference],
            }),
          ],
        );
        expect(await storage.read('stream-turn-2')).toMatchObject({
          answer: candidate,
        });
      } else {
        await noBody();
        if (terminal === 'cancelled')
          expect(original().draft).toBe('Newer draft');
        else if (terminal !== 'no_evidence' && terminal !== 'insufficient')
          expect(screen.getByRole('alert')).toBeTruthy();
      }

      let nextHistory: unknown;
      await act(async () => {
        store.setDraft(1, 'Next question');
        await store.send(1, async (_q, history) => {
          nextHistory = history;
          return { status: 'no_evidence' };
        });
      });
      expect(nextHistory).toBeDefined();
      for (const unverified of [partial, candidate])
        expect(JSON.stringify(nextHistory)).not.toContain(unverified);
    } finally {
      read.open();
      completed.open();
      validate.open();
      await view?.unmount();
      store.dispose();
      await work;
      f.close();
    }
  },
);
