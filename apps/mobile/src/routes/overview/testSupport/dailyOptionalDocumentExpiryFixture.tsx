import { AppState } from 'react-native';
import * as today from '../../../aiFeatures/integration/dailyReportTodayIdentity';
import {
  isRankedDailyObservationStatement,
  reportObservation,
  reportProvider,
} from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { makeMedicalDocumentSourceRecord } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from '../useOverviewDailyReportArtifact';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';

export const optionalInventorySourceText = '공복혈당 103 mg/dL';
const document = syntheticCheckupDocument(
  undefined,
  'synthetic-transient-document.pdf',
  optionalInventorySourceText,
);
const beforeReport = '2035-01-01T06:00:00.000Z';
export const optionalInventoryDocumentId = makeMedicalDocumentSourceRecord(
  document,
  beforeReport,
).id;

export type OptionalDailyDocumentRace =
  | 'persistent in-day lock'
  | 'in-day lock clears after writer'
  | 'outside-day inventory count locked'
  | 'in-day lock clears before writer'
  | 'used document withdrawn while outside count locked'
  | 'used health withdrawn after writer'
  | 'required health read locked';

const busy =
  '[op-sqlite] SQLite error code: 5, description: database is locked';
function inDayInventory(query: string) {
  return (
    query.includes('FROM source_records r') &&
    query.includes("'medical_document'") &&
    query.includes('ORDER BY r.ingested_at')
  );
}
function outsideCount(query: string) {
  return (
    query.includes('SELECT count(*) AS count FROM source_records r') &&
    query.includes("'medical_document'") &&
    query.includes('AND NOT')
  );
}
function Owner(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

/** Mount the same stock widget with an interposed SQL result, not a different report service. */
export async function optionalDailyDocumentRace(
  scenario: OptionalDailyDocumentRace,
) {
  const fixture = await dailyArtifactFixture();
  const { database, generate } = fixture;
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  await saveSyntheticDocument(database, document, undefined, beforeReport);
  const result = { sawWriter: false, rejected: 0, recovered: 0 };
  const delegate = reportProvider();
  generate.mockImplementation(async (...args) => {
    const response = await delegate.generate(...args);
    const message = args[0].messages[1];
    const content =
      message?.role === 'user' && typeof message.content === 'string'
        ? message.content
        : '';
    if (
      !result.sawWriter &&
      content.startsWith('{') &&
      Object.hasOwn(JSON.parse(content), 'facts')
    ) {
      result.sawWriter = true;
      if (scenario === 'used health withdrawn after writer')
        await fixture.repository.delete(
          'health_observation',
          reportObservation.id,
        );
      if (scenario === 'used document withdrawn while outside count locked')
        await fixture.repository.delete(
          'source_record',
          optionalInventoryDocumentId,
        );
    }
    return response;
  });

  function reject(query: string, inDay: boolean) {
    switch (scenario) {
      case 'outside-day inventory count locked':
      case 'used document withdrawn while outside count locked':
        return outsideCount(query);
      case 'required health read locked':
        return isRankedDailyObservationStatement(query);
      case 'in-day lock clears before writer':
        return inDay && result.rejected === 0;
      case 'in-day lock clears after writer':
        return inDay && !result.sawWriter;
      default:
        return inDay;
    }
  }
  const transaction = database.transaction.bind(database);
  const inject = jest
    .spyOn(database, 'transaction')
    .mockImplementation(operation =>
      transaction(tx =>
        operation({
          ...tx,
          async execute(query, args) {
            const inDay = inDayInventory(query);
            if (reject(query, inDay)) {
              result.rejected++;
              throw new Error(busy);
            }
            if (inDay && result.sawWriter) result.recovered++;
            return tx.execute(query, args);
          },
        }),
      ),
    );
  return {
    fixture,
    result,
    entry: () => (
      <Owner active store={fixture.store} services={fixture.services} />
    ),
    restoreSql: () => inject.mockRestore(),
    close() {
      inject.mockRestore();
      clock.mockRestore();
      AppState.currentState = previousPhase;
      fixture.close();
    },
  };
}
