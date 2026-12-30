import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import type { Appointment } from '@orot/domain';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { withUnownedBookmarkCatalogFixture } from '../../../storage/testSupport/unownedBookmarkCatalogFixture';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createAiFeatureServices } from '../featureServices';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { localData } from './featureServiceFixtures';

type Services = Parameters<typeof createAiFeatureServices>;

/** The app's visit turn over one visit in the mounted store. The calling test
 * mocks the route operations and the saved report references. */
export async function roundTripVisitTurn(
  database: SqlDatabase,
  consent: Services[0],
  ports: Omit<NonNullable<Services[1]>, 'loadLocalData'>,
  withVisit?: (
    repository: ReturnType<typeof createRecordRepository>,
    visit: Appointment,
  ) => void,
) {
  const repository = createRecordRepository(database);
  if (!(await repository.get('appointment', appointment.id)))
    await repository.put('appointment', {
      ...appointment,
      effectiveAt: '2035-11-01T00:00:00Z',
    });
  const visit = (await repository.get('appointment', appointment.id))!;
  withVisit?.(repository, visit);
  const data = localData([]).data;
  const dependencies = {
    ...ports,
    loadLocalData: async () => ({
      ...data,
      openConversationArtifactStorage: async () =>
        createConversationArtifactStorage(database),
      repository: {
        ...data.repository,
        readRecord: repository.get.bind(repository),
      },
    }),
  };
  const services = createAiFeatureServices(consent, dependencies);
  const prepareVisitQuestionTurn = createConversationVisitTurn({
    loadLocalData: dependencies.loadLocalData,
    registry: new LocalEvidenceReferenceRegistry(),
    loadSaved: async () => ({
      status: 'ready',
      appointmentId: appointment.id,
      questions: [],
      caveats: [],
      restorationNotice: '',
    }),
    registerSource: services.registerVisitQuestionSource,
  });
  jest
    .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
    .mockResolvedValue(visit);
  jest
    .mocked(openSavedGeneratedReportReferences)
    .mockResolvedValue(
      withUnownedBookmarkCatalogFixture(
        createConversationArtifactStorage(database),
      ),
    );
  return {
    services: { ...services, prepareVisitQuestionTurn },
    dependencies,
    consent,
  };
}
