import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import { createMedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  protection,
  holdMedicalCatalogOwnership,
} from '../testSupport/importedMedicalDocumentsFixture';
import {
  recentRouteProps,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

const date = '2035-01-01T00:00:00Z';
const legacyId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const title = 'Synthetic catalog access original.pdf';
const body = 'Synthetic unchanged original excerpt.';
const staged = {
  id,
  displayName: title,
  contentHash: `sha256:${'a'.repeat(64)}` as const,
  sections: [
    {
      id: 'doc-page-one',
      text: body,
      pageNumber: 1,
      startOffset: 0,
      endOffset: body.length,
    },
  ],
};

test.each([
  ['files', false],
  ['photos', false],
  ['files', true],
  ['photos', true],
] as const)(
  'owned %s import remains visible after file reopen, legacy audio present=%s',
  async (source, legacy) => {
    const old = AppState.currentState;
    AppState.currentState = 'active';
    protection(() => true);
    try {
      await withReopenableDatabase(async db => {
        let repository = attachReadableRecordList(
          createRecordRepository(db.database),
          db.database,
        );
        if (legacy)
          await db.database.execute(
            'INSERT INTO source_records (id, recorded_at, ingested_at, payload_json) VALUES (?, ?, ?, ?)',
            [
              legacyId,
              date,
              date,
              JSON.stringify({
                id: legacyId,
                sourceKind: 'audio_recording',
                effectiveAt: date,
                recordedAt: date,
                ingestedAt: date,
                provenance: { origin: 'imported', sourceRecordIds: [] },
                reviewState: { status: 'unreviewed' },
                legacyField: true,
              }),
            ],
          );
        const service = createMedicalDocumentImportService({
          loadRepository: async () => repository,
          isCurrentRepository: c => c === repository,
          retainedConversationSourceIds: async () => [],
          pick: async () => staged,
          now: () => date,
          fileDeletion: {
            reconcile: jest.fn(),
            stage: jest.fn(),
            restore: jest.fn(),
            commit: jest.fn(),
            ensureOriginal: jest.fn(),
            discard: jest.fn(),
          },
        });
        expect(await service.selectDocument(source)).toEqual(staged);
        expect(await service.saveDocument(staged)).toBe('saved');
        db.reopen();
        repository = attachReadableRecordList(
          createRecordRepository(db.database),
          db.database,
        );
        await expect(service.getDocument(id)).resolves.toMatchObject({
          id,
          title,
          contentHash: staged.contentHash,
          evidenceSpans: [{ text: body }],
        });
        const controller =
          createNavigationController<AppNavigationRoute>('root');
        const owner = holdMedicalCatalogOwnership();
        const view = await renderRecords(
          controller,
          { ...recentRouteProps(), documentImportService: service },
          false,
          undefined,
          undefined,
          owner.bind,
        );
        try {
          await fireEvent.press(
            screen.getByTestId('records-open-imported-medical-documents'),
          );
          expect(
            await screen.findByRole('header', { name: '가져온 의료 문서' }),
          ).toBeTruthy();
          await waitFor(() =>
            expect(
              screen.queryByTestId('medical-document-catalog-retry')
                ? 'loaded catalog reports unavailable'
                : within(
                      screen.getByTestId('medical-document-source-library'),
                    ).queryByText(title)
                  ? 'document row appears'
                  : 'waiting',
            ).toBe('document row appears'),
          );
          await fireEvent.press(
            within(
              screen.getByTestId('medical-document-source-library'),
            ).getByTestId('medical-document-source-0'),
          );
          expect(await screen.findByText(body)).toBeTruthy();
        } finally {
          await view.unmount();
        }
      });
    } finally {
      AppState.currentState = old;
    }
  },
);
