import { AppointmentSchema } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import * as apple from '../../../providers/apple/nativeBridge';
import * as projection from '../dailyReportProjection';
import {
  prepareReportDatabase,
  reportObservation,
} from './dailyReportFailureStageFixtures';

/** Seed the same protected Daily inputs and independently observe reads and ownership. */
export async function prepareDailyAppleOwnerFixture(
  database: SqlDatabase,
  excerptText = {
    prefix: 'A'.repeat(500),
    supplement: 'Lab note 2035-01-01T00:00:00+00:00: sodium 139 mmol/L.',
  },
) {
  await prepareReportDatabase(database);
  const { prefix, supplement } = excerptText;
  const document = syntheticCheckupDocument(
    undefined,
    'Synthetic checkup',
    prefix + supplement,
  );
  const at = '2035-01-01T06:00:00.000Z';
  await saveSyntheticDocument(
    database,
    document,
    '2035-01-01T00:00:00+00:00',
    at,
  );
  const [excerpt] = makeMedicalDocumentEvidenceSpans(document, at);
  if (!excerpt) throw new Error('Missing synthetic Daily excerpt.');
  const records = createRecordRepository(database);
  const appointment = AppointmentSchema.parse({
    id: 'synthetic-appointment',
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    status: 'scheduled',
  });
  await records.put('appointment', appointment);
  const readSources = () =>
    Promise.all([
      records.get('appointment', appointment.id),
      records.get('health_observation', reportObservation.id),
      records.get('evidence_span', excerpt.id),
    ]);
  const originalSources = await readSources();
  const controller = new AbortController();
  const projections = jest.spyOn(projection, 'dailyReportProviderFacts');
  const bridge = apple.appleFoundationModelsNativeBridge;
  const epoch = jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('1');
  const cancel = jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
  return {
    prefix,
    supplement,
    excerpt,
    appointment,
    readSources,
    originalSources,
    controller,
    projections,
    bridge,
    epoch,
    cancel,
  };
}
