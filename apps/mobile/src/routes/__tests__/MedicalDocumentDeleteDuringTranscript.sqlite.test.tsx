import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { Alert, AppState, Platform } from 'react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  recording,
  segment,
} from '../../aiFeatures/integration/testSupport/dailyReportTranscriptFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { bindTranscriptCorrectionVisibility } from '../../storage/transcriptCorrectionVisibility';
import { MedicalDocumentDestination } from '../MedicalDocumentDestination';
import { recentRouteProps } from '../testSupport/recentRecordsRouteTestSupport';

test('a transcript that finishes while a deletion is confirmed does not cancel it', () =>
  withMigratedDatabase(async connection => {
    AppState.currentState = 'active';
    jest.replaceProperty(Platform, 'OS', 'ios');
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      protectedDataAvailable: async () => true,
      currentPhase: () => 'active',
      subscribe: () => () => undefined,
      begin: jest.fn(),
      end: jest.fn(),
      isActive: jest.fn(),
    } as never);
    const database = guardedNativeDatabase(connection.database);
    const records = bindTranscriptCorrectionVisibility(
      createRecordRepository(database),
      database,
    );
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const row = {
      id: 'synthetic-document',
      sourceKind: 'medical_document',
      title: 'Synthetic.pdf',
      ingestedAt: '2035-01-01T00:00:00Z',
      contentHash: `sha256:${'a'.repeat(64)}`,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    };
    const listDocuments = jest.fn(async () => [row]);
    const service = {
      ...recentRouteProps().documentImportService!,
      listDocuments,
    };
    const remove = jest.fn(async () => ({ cleanupPending: false }));
    await render(
      <MedicalDocumentDestination
        catalog
        active
        service={service as never}
        openDocument={jest.fn()}
        deleteDocument={remove as never}
        onBack={async () => true}
      />,
    );
    await fireEvent(
      await screen.findByTestId(`medical-document-swipe-${row.id}`),
      'materialSwipeAction',
      {
        nativeEvent: {
          index: 0,
          actionID: `medical-document-delete-${row.id}`,
        },
      },
    );
    expect(alert).toHaveBeenCalledTimes(1);
    const reads = listDocuments.mock.calls.length;
    const source = recording('synthetic-recording', '2035-01-01T01:00:00Z');
    await records.put('source_record', source);
    await act(async () => {
      await records.transcripts.append([segment(source)]);
    });
    expect(listDocuments).toHaveBeenCalledTimes(reads);
    await act(async () => {
      alert.mock.calls[0]?.[2]?.[1]?.onPress?.();
    });
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  }));
