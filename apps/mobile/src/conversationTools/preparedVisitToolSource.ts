import { selectNextAppointment } from '../routes/nextAppointment';
import { prepareOwnedVisitQuestionFact } from '../aiFeatures/integration/prepareOwnedVisitQuestionFact';
import { loadSavedVisitQuestionState } from '../aiFeatures/integration/savedVisitQuestions';
import { loadVisitQuestionAppointment } from '../aiFeatures/integration/visitQuestionAppointment';
import { samePreparedVisit } from '../aiFeatures/integration/visitRoutePreparation';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import type { ConversationToolContext } from './conversationToolContext';

export async function readPreparedVisitToolSource(input: {
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly receipt: NonNullable<
    ConversationToolContext['preparedVisitReceipt']
  >;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
}) {
  const { data, registry, signal } = input;
  const current = () => !signal.aborted && input.current();
  if (!current()) return;
  const confirmNative = input.receipt.openProtection();
  if (
    !confirmNative ||
    !data.openConversationArtifactStorage ||
    !data.conversationArtifactDiscovery
  )
    return;
  const confirm = async () =>
    current() && (await confirmNative()) === true && current();
  if (!(await confirm())) return;
  // Loaded on first use, in the same way as the possibility reader.
  const secure =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  if (!(await confirm())) return;
  const database = await secure.openLocalAgentMemoryDatabase();
  const ownsDatabase = () => secure.isCurrentLocalAgentMemoryDatabase(database);
  if (!ownsDatabase() || !(await confirm())) return;
  const appointments = await secure.openLocalAppointmentRepository();
  if (!ownsDatabase() || !(await confirm())) return;
  const appointment = selectNextAppointment(
    await appointments.list(),
    Date.now(),
  );
  if (!appointment || !ownsDatabase() || !(await confirm())) return;
  const capability = input.receipt.select(appointment);
  if (!capability?.current()) return;
  const ownerCurrent = () =>
    current() && ownsDatabase() && capability.current();
  const storage = await data.openConversationArtifactStorage();
  if (!ownerCurrent() || !(await confirm())) return;
  const records = await secure.openLocalStorage();
  if (!ownerCurrent() || !(await confirm())) return;
  const prepared = await prepareOwnedVisitQuestionFact({
    owner: {
      ...capability,
      current: ownerCurrent,
      protectedDataAvailable: confirm,
    },
    storage,
    data,
    signal,
    async loadAppointment(now, id) {
      if (!ownerCurrent() || !(await confirm())) return null;
      const fresh = selectNextAppointment(
        await appointments.list(),
        Date.now(),
      );
      if (
        !fresh ||
        !samePreparedVisit(fresh, appointment) ||
        !ownerCurrent() ||
        !(await confirm())
      )
        return null;
      return loadVisitQuestionAppointment(now, id);
    },
    loadSaved: (boundRegistry, id) =>
      loadSavedVisitQuestionState({
        appointmentId: id,
        records,
        sourceReader: data.repository,
        registry: boundRegistry,
        readHealthContext: data.readHealthContext,
        data,
        currentEvidenceOnly: true,
      }),
  });
  if (!prepared || !ownerCurrent() || !(await confirm())) return;
  const discovery = await data.conversationArtifactDiscovery(registry);
  if (!ownerCurrent() || !(await confirm())) return;
  const turnId = capability.turnId;
  const detail = await discovery.readForModel(turnId, signal);
  if (
    !detail ||
    detail.metadata.id !== turnId ||
    detail.sourceStatus !== 'current' ||
    !(await prepared.revalidate(signal))
  )
    return;
  return {
    prepared,
    detail,
    discovery: {
      read: discovery.read,
      readForModel: discovery.readForModel,
      openSaved: discovery.openSaved,
    },
    current: ownerCurrent,
  };
}
