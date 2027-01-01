import { protectedData } from '../../../test-support/mocks/unlockedDevice';
import { fireEvent, render } from '@testing-library/react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { EvidenceSourceDetailScreen } from '../../aiFeatures/integration/EvidenceSourceDetailScreen';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { withDatabasePath } from '../../../test-support/withMigratedDatabase';
import { ConversationMessage } from '../ConversationMessage';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { ResolveArchivedCitationContext } from '../useArchivedCitationOpen';

test.each([
  ['apple-foundation-models', 'edit', 'changed'],
  ['synthetic-cloud', 'edit', 'changed'],
  ['apple-foundation-models', 'delete', 'missing'],
  ['synthetic-cloud', 'delete', 'missing'],
] as const)(
  'reopens %s after %s and opens the original source as %s',
  async (providerId, mutation, expected) => {
    await withDatabasePath(true, async filename => {
      const f = await setup(filename);
      let saved: Awaited<ReturnType<typeof f.save>>;
      let original: unknown;
      try {
        saved = await f.save('original-citation', {
          providerId,
          modelId: 'synthetic-model',
          answer: 'Original saved answer',
          sources: [f.external, f.personal],
          citations: [f.external.reference, f.personal.reference],
        });
        original = (await f.display([saved.id]))[0];
        if (mutation === 'edit') {
          await f.repository.put('health_observation', {
            ...f.inside,
            value: { kind: 'quantity', amount: 117, unit: 'count/min' },
          });
        } else {
          await f.repository.delete('health_observation', f.inside.id);
        }
      } finally {
        f.close();
      }
      const connection = createHealthEvidenceTestDatabase(filename);
      const storage = createConversationArtifactStorage(connection.database);
      const repository = createLocalHealthEvidenceRepository(
        connection.database,
      );
      const sourceRead = jest.spyOn(repository, 'readRecord');
      const local = jest.fn(
        async () =>
          ({
            openConversationArtifactStorage: async () => storage,
            repository,
            loadStaleArtifacts: createLocalEvidenceData(connection.database)
              .loadStaleArtifacts,
          }) as unknown as AiFeatureLocalData,
      );
      const archive = createArchivedCitationService(local);
      const onOpenSource = jest.fn(),
        onLinkError = jest.fn(),
        registryFallback = jest.fn();
      try {
        const page = await conversationSavedHistoryDisplayOption(
          async () => storage,
        )(saved.sessionId, 0, new AbortController().signal);
        const row = page.rows[0]!;
        expect(row).toMatchObject({
          answer: saved.answer,
          savedCitationSourceCount: 0,
        });
        expect(row).toMatchObject({
          savedCitations: (original as { savedCitations: unknown })
            .savedCitations,
        });
        const message = savedHistoryTranscript(
          [{ row, questionId: -1, answerId: -2 }],
          [],
        )[1]!;
        const mountTranscript = () =>
          render(
            <ResolveArchivedCitationContext.Provider value={archive.resolve}>
              <ConversationMessage
                message={message}
                onOpenSource={onOpenSource}
                onLinkError={onLinkError}
              />
            </ResolveArchivedCitationContext.Provider>,
          );
        let ui = await mountTranscript();
        try {
          expect(ui.getByText(saved.answer)).toBeTruthy();
          expect(local).not.toHaveBeenCalled();
          const chipId = 'rag-conversation-message--2-citation-1';
          protectedData.available = false;
          await fireEvent.press(ui.getByTestId(chipId));
          expect(local).not.toHaveBeenCalled();
          const locked = onOpenSource.mock.calls[0]!;
          await ui.unmount();
          const lockedDetail = await render(
            <EvidenceSourceDetailScreen
              reference={locked[0]}
              sourceOwner={locked[1]}
              readColdSource={archive.read}
              readSource={registryFallback}
              onBack={jest.fn()}
            />,
          );
          try {
            expect(
              await lockedDetail.findByTestId('ai-feature-source-unavailable'),
            ).toBeTruthy();
            expect(sourceRead).not.toHaveBeenCalled();
          } finally {
            await lockedDetail.unmount();
          }
          protectedData.available = true;
          ui = await mountTranscript();
          await fireEvent.press(ui.getByTestId(chipId));
          const selected = onOpenSource.mock.calls[1]!;
          expect(selected[0]).toEqual(f.personal.reference);
          await ui.unmount();
          const detail = await render(
            <EvidenceSourceDetailScreen
              reference={selected[0]}
              sourceOwner={selected[1]}
              readColdSource={archive.read}
              readSource={registryFallback}
              onBack={jest.fn()}
            />,
          );
          try {
            expect(
              await detail.findByTestId('ai-feature-source-' + expected),
            ).toBeTruthy();
            expect(sourceRead).toHaveBeenCalled();
            expect(onLinkError).not.toHaveBeenCalled();
            expect(registryFallback).not.toHaveBeenCalled();
          } finally {
            await detail.unmount();
          }
          expect(
            await storage.readProtectedPromptHistory(
              saved.sessionId,
              0,
              [],
              new AbortController().signal,
            ),
          ).toEqual([]);
          expect(
            (await storage.readManyWithAncestry([saved.id])).items.filter(
              Boolean,
            ),
          ).toEqual([]);
        } finally {
          await ui.unmount();
        }
      } finally {
        connection.close();
      }
    });
  },
  60000,
);
