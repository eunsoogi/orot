import { act, render, screen } from '@testing-library/react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { conversationReceiptSelection } from '../../aiFeatures/integration/conversationReceiptSelection';
import { conversationStreamObservers } from '../../aiFeatures/integration/conversationStreamObservers';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { gate } from '../../aiFeatures/integration/testSupport/appleVisitOpeningFixture';
import { readySelection } from '../../providers/selection/selectedAiProviderResolution';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { runRagConversationTurn } from '../service';
import { orderedAdapter, routes } from '../testSupport/orderedEvidenceAdapters';
import { discarded } from '../testSupport/streamedEvidenceFixture';
import { Transcript } from '../testSupport/VerifiedStreamTranscript';

test.each(routes)(
  '%s leaves no stopped answer in a live or interrupted session',
  route =>
    withMigratedDatabase(async ({ database }) => {
      const f = orderedAdapter(route);
      const { execution, provider } = f.run;
      const { providerId, modelId, remoteProcessing } = execution;
      const selection = { providerId, modelId };
      const ready = readySelection(selection, [
        {
          provider,
          modelId,
          displayName: 'Synthetic',
          privacyBoundary: remoteProcessing
            ? 'selected-context-remote'
            : 'on-device',
          availability: { status: 'available' },
        },
      ]);
      const storage = createConversationArtifactStorage(database);
      let id = 0;
      const store = createConversationSessions({
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => `ordered-${++id}`,
          now: () => '2026-12-16T00:00:00.000Z',
        }),
      });
      const view = await render(<Transcript store={store} />);
      const waiting = gate();
      const release = gate();
      const snapshots: unknown[] = [];
      const unsubscribe = store.subscribe(() =>
        snapshots.push(store.getSnapshot()),
      );
      let pending: Promise<void> | undefined;
      const validated = jest.fn();
      const assertPrivate = async () => {
        expect(JSON.stringify([snapshots, view.toJSON()])).not.toMatch(
          /answerKind|late-answer/u,
        );
        expect(JSON.stringify([snapshots, view.toJSON()])).not.toContain(
          discarded,
        );
        expect(
          screen.queryAllByTestId(
            /^rag-conversation-message-.*-citation-\d+$/,
            { includeHiddenElements: true },
          ),
        ).toHaveLength(0);
        expect(await storage.read('ordered-2')).toBeNull();
        expect(validated).not.toHaveBeenCalled();
        expect(f.search).not.toHaveBeenCalled();
      };
      try {
        await act(async () => {
          store.setDraft(1, f.question);
          pending = store.send(
            1,
            async (question, previousMessages, signal, observer) => {
              const selected = conversationReceiptSelection(ready, {
                ...observer,
                expectedConversationModel: {
                  ...selection,
                  isCurrent: () => true,
                  isDurablyCurrent: async () => true,
                },
              });
              if (selected.status !== 'ready')
                throw new Error('Expected a ready selection');
              const hooks = conversationStreamObservers(
                observer,
                false,
                new LocalEvidenceReferenceRegistry(),
                selection,
              );
              return runRagConversationTurn(
                {
                  ...f.fresh,
                  question,
                  previousMessages,
                  entryIntent: 'conversation',
                  loadCurrentEvidence: async () => ({
                    batch: f.run.initialEvidence,
                    chunks: [],
                  }),
                  workflow: {
                    ...f.fresh.workflow,
                    provider: selected.provider,
                  },
                  onValidatedEvidence: validated,
                },
                {
                  signal,
                  ...hooks,
                  async beforeTaskStream(input, active) {
                    await hooks.beforeTaskStream?.(input, active);
                    if (input.request.toolChoice !== 'required') return;
                    waiting.open();
                    await release.wait;
                  },
                },
              );
            },
          );
          await Promise.race([
            waiting.wait,
            pending.then(() => {
              throw new Error('Expected a required read');
            }),
          ]);
        });
        expect(f.events).toEqual(['kind', 'cancel']);
        expect(f.cancelled).toEqual([f.streamIds[0]]);
        expect(
          (
            await database.execute(
              'SELECT id,status FROM conversation_requests',
            )
          ).rows,
        ).toEqual([{ id: 'ordered-2', status: 'active' }]);
        await assertPrivate();
        await act(async () => {
          store.cancel(1);
          release.open();
          await pending;
        });
        expect(store.getSnapshot().sessions[0]?.busy).toBe(false);
        expect(f.requests).toHaveLength(1);
        await assertPrivate();
      } finally {
        unsubscribe();
        release.open();
        store.dispose();
        await pending;
        await view.unmount();
      }
    }),
);
