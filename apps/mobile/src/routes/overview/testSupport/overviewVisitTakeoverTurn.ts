import { checkedUpcomingCalendarAppointment } from '../../../agent/visitQuestions/appointmentFreshness';
import { localEvidenceFingerprint } from '../../../agent/visitQuestions/localEvidenceFingerprint';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { prepareUpcomingVisitQuestionContext } from '../../../agent/visitQuestions/localContext';
import { visitAppointmentRevision } from '../../../agent/visitQuestions/visitAppointmentRevision';
import type { VisitFixture } from './overviewVisitTakeoverTypes';
import { createConversationVisitTurn } from '../../../aiFeatures/integration/conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { createVisitQuestionSourceService } from '../../../aiFeatures/integration/visitQuestionSourceRegistration';
import { defaultVisitQuestionRouteOperations } from '../../../aiFeatures/integration/visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../../../aiFeatures/integration/visitQuestionsRouteSave';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { SelectedAiResolution } from '../../../providers/selection/resolveSelectedAiProvider';
import type { VisitSceneFault } from './overviewVisitTakeoverTypes';

/** Wires local evidence, saved questions, appointment reads, and visit turn execution. */
export function buildVisitTakeoverTurn(input: {
  fixture: VisitFixture;
  fault: VisitSceneFault;
  consentPort: ExecutionConsentPort | undefined;
  selectedAi: SelectedAiResolution;
  getReads: () => number;
  incrementReads: () => void;
  setOutcome: (value: RagConversationOutcome | undefined) => void;
}) {
  const { fixture: f, fault } = input;
  const appointment = f.prepared.appointment;
  const wrapTool = (
    tool: NonNullable<typeof f.prepared.healthContextTool>,
  ) => ({
    ...tool,
    async search(...args: Parameters<typeof tool.search>) {
      if (fault.health) fault.health();
      const batch = await tool.search(...args);
      if (!fault.healthCoverageGap || 'status' in batch) return batch;
      // Coverage gaps force mixed mode so on-device executes a tool call instead of the initial seed shortcut.
      return {
        ...batch,
        coverage: batch.coverage.map(row => ({
          ...row,
          gaps: [...row.gaps, 'quantity_sensor_series_limit_reached'],
          truncated: true,
        })),
      };
    },
  });
  jest
    .mocked(prepareUpcomingVisitQuestionContext)
    .mockImplementation((async (opts?: {
      allowEligibleVisitEdit?: boolean;
    }) => {
      const latestAppointment =
        (await f.records.get('appointment', appointment.id)) ??
        f.prepared.appointment;
      const latestRevision = visitAppointmentRevision(latestAppointment);
      const latestFingerprint = localEvidenceFingerprint(latestAppointment);
      const revalidateEvidence: typeof f.prepared.revalidateEvidence = async (
        citations,
        options,
      ) => {
        const current = await f.records.get('appointment', appointment.id);
        if (
          checkedUpcomingCalendarAppointment(current, now, appointment.id)
            .kind !== 'available'
        )
          return false;
        if (
          (!opts?.allowEligibleVisitEdit || options?.atSave) &&
          localEvidenceFingerprint(current) !== latestFingerprint
        )
          return false;
        return f.prepared.revalidateEvidence(citations, options);
      };
      return {
        ...f.prepared,
        appointment: latestAppointment,
        appointmentRevision: latestRevision,
        revalidateEvidence,
        healthContextTool: wrapTool(f.prepared.healthContextTool!),
        overviewHealthContextTool: wrapTool(
          f.prepared.overviewHealthContextTool!,
        ),
        saveReviewedQuestions: (
          questions: unknown,
          expectedSavedQuestions?: unknown,
          generationCaveats?: unknown,
          generationQuestionIds?: unknown,
          generationNotices?: unknown,
        ) =>
          f.save({
            questions: questions as never,
            expectedAppointmentRevision: latestRevision,
            ...(expectedSavedQuestions
              ? { expectedSavedQuestions: expectedSavedQuestions as never }
              : {}),
            ...(generationCaveats
              ? { generationCaveats: generationCaveats as never }
              : {}),
            ...(generationQuestionIds
              ? { generationQuestionIds: generationQuestionIds as never }
              : {}),
            ...(generationNotices
              ? { generationNotices: generationNotices as never }
              : {}),
            revalidateEvidence: (
              citations: Parameters<typeof f.prepared.revalidateEvidence>[0],
              options: Parameters<typeof f.prepared.revalidateEvidence>[1],
            ) =>
              f.prepared.revalidateEvidence(citations, {
                allowEmpty: options?.allowEmpty ?? false,
                atSave: false,
              }),
          } as never),
      };
    }) as never);
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
    .mockImplementation(async () => {
      input.incrementReads();
      const override = fault.appointment?.(input.getReads());
      return (
        override !== undefined
          ? override
          : ((await f.records.get('appointment', appointment.id)) ?? null)
      ) as never;
    });
  // Production save path; only the lazy import is replaced because Jest cannot run it.
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'save')
    .mockImplementation(saveInput =>
      saveVisitQuestionRoute(saveInput, async () =>
        require('../../../agent/visitQuestions/localContext'),
      ),
    );
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = createLocalHealthEvidenceRepository(f.database);
  const loadSaved = (id: string) =>
    loadSavedVisitQuestionState({
      appointmentId: id,
      records: f.records,
      sourceReader: repository,
      readHealthContext: f.read,
      registry,
    });
  const loadLocalData = async () => ({
    ...localData([]).data,
    repository,
    readHealthContext: f.read,
  });
  const { registerVisitQuestionSource } = createVisitQuestionSourceService(
    registry,
    loadLocalData,
  );
  const turn = createConversationVisitTurn({
    loadLocalData,
    registry,
    loadSaved,
    registerSource: registerVisitQuestionSource,
    generatedArtifactTools: async () => fault.artifacts?.() as never,
  });
  const prepare = async (
    question: string,
    _h: unknown,
    signal: AbortSignal | undefined,
    observer: unknown,
    context: unknown,
  ) => {
    const outcome = await turn({
      question,
      signal: signal!,
      observer: observer as never,
      context: context as never,
      consent: input.consentPort,
      resolveSelectedAi: async () => input.selectedAi,
      confirmConsent: async () => fault.consent !== false,
    });
    input.setOutcome(outcome);
    await fault.afterAnswer?.();
    return outcome;
  };
  return { registry, loadSaved, registerVisitQuestionSource, prepare };
}
