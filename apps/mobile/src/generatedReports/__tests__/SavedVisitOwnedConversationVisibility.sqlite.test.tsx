import '../../../test-support/mocks/unlockedDevice';
import '../testSupport/mockReportReader';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { seedEditedVisitRecordsSource } from '../testSupport/editedVisitRecordsSourceFixture';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import type {
  GeneratedReportCitationSelection,
  GeneratedReportDetailDestinationProps,
} from '../types';
import {
  attachProtectedReadEpoch,
  protectedDatabaseOwnerIdentity,
} from '../../storage/protectedReadLease';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

function mountSource(selection: GeneratedReportCitationSelection) {
  return render(
    <GeneratedReportSourceDestination
      active
      selection={selection}
      routeKey="visit-source"
      onBack={jest.fn()}
    />,
  );
}

function mountDetail(
  row: GeneratedReportDetailDestinationProps['row'],
  openReportSource: GeneratedReportDetailDestinationProps['openReportSource'],
) {
  return render(
    <GeneratedReportDetailDestination
      active
      row={row}
      openReportSource={openReportSource}
    />,
  );
}

const modes = [
  'unrelated',
  'related',
  'missing-owner',
  'unknown',
  'malformed',
  'foreign-owner',
] as const;

test.each(modes)(
  'saved Visit child only ignores an owned, independent, typed visibility notice: %s',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const database = connection.database;
    if (mode !== 'missing-owner') {
      // Use the stock local identity registry only for this sterile SQLite.
      // Native transport and protection behavior are not simulated here.
      attachProtectedReadEpoch(database, {
        ownerIdentity: {},
        active: 0,
        mutation: 0,
        recordMutation: 0,
        workoutMutation: 0,
        pendingWorkoutMetadata: 0,
        pending: 0,
        dirtyTransactions: 0,
      });
    }
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    try {
      await runMigrations(database);
      const records = createRecordRepository(database);
      const current = (candidate: typeof database) => candidate === database;
      jest.mocked(currentCanonicalEvidenceOwner).mockReturnValue(database);
      jest
        .mocked(isCurrentLocalRecordRepository)
        .mockImplementation(candidate => candidate === records);
      const { question, updatedText } = await seedEditedVisitRecordsSource(
        database,
        records,
        'meal',
      );
      const conversation = createConversationArtifactStorage(database, current);
      const session = 'fixture-visit-conversation';
      const generation = await conversation.currentGeneration();
      await conversation.createSession(session, generation);
      if (mode === 'related') {
        const parent = {
          id: 'fixture-visit-generated-parent',
          sessionId: session,
          createdAt: '2026-10-05T00:00:00.000Z',
          providerId: 'fixture-provider',
          modelId: 'fixture-model',
          status: 'complete' as const,
          question: 'Synthetic fixture question',
          answer: 'Synthetic fixture answer',
          sources: [],
          citations: [],
        };
        await conversation.append(parent);
        await records.put('visit_question', {
          ...question,
          generatedArtifactSources: [
            {
              kind: 'generated_conversation',
              type: 'conversation_turn',
              id: parent.id,
              revision: fingerprint(parent),
            },
          ],
        });
      }
      const reader = createGeneratedReportReader(
        database,
        {
          data: async () => ({
            ...localData([]).data,
            repository: createLocalHealthEvidenceRepository(database),
            isCurrentDatabase: () => true,
          }),
          records: async () => records,
        },
        current,
      );
      jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
      const row = (await reader.list()).find(
        item => item.kind === 'visit_questions',
      )!;
      const taps = jest.fn(
        (_selection: GeneratedReportCitationSelection) => true,
      );
      const detail = await mountDetail(row, taps);
      await fireEvent.press(await screen.findByTestId('next-visit-source-0-0'));
      const selected = taps.mock.calls[0]?.[0];
      if (!selected) throw new Error('No owned source');
      await detail.unmount();
      const source = await mountSource(selected);
      expect(await screen.findByText(updatedText)).toBeVisible();
      const owner = protectedDatabaseOwnerIdentity(database);
      expect(Boolean(owner)).toBe(mode !== 'missing-owner');
      const calls = jest.mocked(openGeneratedReportReader).mock.calls.length;

      await act(async () => {
        if (mode === 'unknown')
          notifyConversationVisibilityChanged(undefined, 'hidden', owner);
        else if (mode === 'malformed')
          notifyConversationVisibilityChanged('  ', 'hidden', owner);
        else if (mode === 'foreign-owner')
          notifyConversationVisibilityChanged(session, 'hidden', {});
        else
          expect(await conversation.hideSession(session, 0, generation)).toBe(
            1,
          );
      });
      expect(await records.get('visit_question', question.id)).toMatchObject({
        id: question.id,
      });
      if (mode === 'unrelated') {
        expect(await conversation.activeSessionVersion(session)).toBeNull();
        expect(
          screen.queryByTestId('generated-report-source-unavailable'),
        ).toBeNull();
        expect(screen.getByText(updatedText)).toBeVisible();
        await act(async () => {
          expect(
            await conversation.undoHiddenSession(session, 1, generation),
          ).toBe(2);
        });
        expect(screen.getByText(updatedText)).toBeVisible();
      } else {
        expect(
          await screen.findByTestId('generated-report-source-unavailable'),
        ).toBeVisible();
        expect(screen.queryByText(updatedText)).toBeNull();
      }
      expect(openGeneratedReportReader).toHaveBeenCalledTimes(calls);
      await source.unmount();
    } finally {
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      AppState.currentState = phase;
      connection.close();
    }
  },
);
