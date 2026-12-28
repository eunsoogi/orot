import { visitAppointmentRevision } from '../../../agent/visitQuestions/visitAppointmentRevision';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { assignFixtureQuestionIds } from '../testSupport/visitQuestionFixtureIdentity';
import {
  expectChosenHealthRead,
  generatedVisitModes,
  seedChosenHealthRead,
  smallOnDevice,
  prepareGeneratedVisitProductionProvider,
} from '../testSupport/generatedVisitProductionProvider';
import { createRecordRepository } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createAiFeatureServices } from '../featureServices';
import { localData, consent } from '../testSupport/featureServiceFixtures';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import * as contextLoader from '../visitQuestionsContextLoader';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import { selectedOption } from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { visitQuestionToolOffer } from '../../../agent/visitQuestions/visitToolOffer';
import { onDeviceReportRoute } from '../testSupport/onDeviceReportRoute';
test.each(generatedVisitModes)(
  'visit production preserves generated lineage (%s, window %s, guided %s, consent %s, health %s)',
  async (privacy, contextWindowTokens, guided, consentAllowed, sixth) => {
    return withMigratedDatabase(async connection => {
      if (sixth === 'selected_health')
        await seedChosenHealthRead(connection.database);
      const storage = createConversationArtifactStorage(connection.database);
      await storage.createSession('session', await storage.currentGeneration());
      await storage.append({
        id: 'private-turn',
        sessionId: 'session',
        createdAt: '2026-10-05T00:00:00.000Z',
        providerId: 'provider',
        modelId: 'model',
        status: 'complete',
        question: 'Synthetic question',
        answer: 'Synthetic examination result',
        sources: [],
        citations: [],
      });
      await storage.createSession(
        'uncited-session',
        await storage.currentGeneration(),
      );
      await storage.append({
        id: 'uncited-turn',
        sessionId: 'uncited-session',
        createdAt: '2026-10-04T00:00:00.000Z',
        providerId: 'provider',
        modelId: 'model',
        status: 'complete',
        question: 'Synthetic earlier question',
        answer: 'Synthetic earlier result',
        sources: [],
        citations: [],
      });
      const data = Object.assign(localData([]).data, {
        conversationArtifactDiscovery: async (
          registry: import('../evidenceRegistry').LocalEvidenceReferenceRegistry,
        ) =>
          createConversationArtifactDiscovery({
            database: connection.database,
            storage,
            data,
            registry,
          }),
      });
      const services = createAiFeatureServices(consent, {
        loadLocalData: async () => data,
      });
      const generated = await services.generatedArtifactTools!();
      const production = prepareGeneratedVisitProductionProvider(
        connection.database,
        guided,
        sixth,
      );
      const { healthRead, prepared, requests } = production;
      const provider =
        privacy === 'on-device'
          ? onDeviceReportRoute(
              production.provider,
              contextWindowTokens === 4096 ? smallOnDevice : undefined,
            )
          : production.provider;
      const { selection, option } = selectedOption(provider, privacy);
      const loader = jest
        .spyOn(contextLoader, 'loadVisitQuestionsContext')
        .mockResolvedValue({
          prepareUpcomingVisitQuestionContext: async () => prepared,
        } as never);
      const bounded = (contextWindowTokens ?? Infinity) < 32_768;
      const controller = new AbortController();
      const authorize = jest.fn(async () => consentAllowed);
      const result = await defaultVisitQuestionRouteOperations.generate({
        appointment: prepared.appointment,
        selectedAi: {
          status: 'ready',
          selection,
          option: { ...option, contextWindowTokens },
          provider,
          modelId: selection.modelId,
          recipient: privacy === 'on-device' ? 'on-device' : 'selected-account',
          remoteProcessing: privacy !== 'on-device',
        },
        confirmConsent: authorize,
        signal: controller.signal,
        generatedArtifactTools: services.generatedArtifactTools,
      });
      loader.mockRestore();
      controller.abort();
      if (sixth === 'refused') {
        // Too small for the shared list: refused whole, never a shorter list.
        expect(result.status).toBe('budget_exceeded');
        expect(requests).toEqual([]);
        return;
      }
      if (!consentAllowed) {
        expect(result.status).toBe('consent_required');
        expect(requests).toEqual([]);
        return;
      }
      if (sixth === 'needs_read' || sixth === 'unsolicited_tool') {
        expect(result.status).toBe(
          sixth === 'needs_read' ? 'budget_exceeded' : 'rejected_output',
        );
        expect(requests).toHaveLength(2);
        expect(requests[1]?.tools).toBeUndefined();
        expect(healthRead).not.toHaveBeenCalled();
        return;
      }
      expect(result.status).toBe('ready');
      if (sixth === 'selected_health') {
        expectChosenHealthRead(requests, healthRead);
      } else if (sixth) {
        expect(requests[1]?.tools).toBeUndefined();
        expect(healthRead).not.toHaveBeenCalled();
      }
      if (bounded && sixth !== 'selected_health') {
        expect(requests).toHaveLength(3);
        expect(requests[0]?.tools?.map(tool => tool.name).sort()).toEqual(
          [...visitQuestionToolOffer(true).offered].sort(),
        );
        expect(requests.map(request => request.maxOutputTokens)).toEqual(
          Array(3).fill(privacy === 'on-device' ? undefined : 1024),
        );
      }
      if (privacy !== 'on-device')
        expect(authorize).toHaveBeenCalledWith(
          expect.objectContaining({
            consentScope: expect.objectContaining({
              dataCategories: expect.arrayContaining(['generated_artifacts']),
              policyVersion: 'local-artifacts-v1',
            }),
          }),
        );
      if (result.status !== 'ready') throw new Error('No generated question');
      const source = result.questions[0]!.citations[0]!;
      expect(
        await result.validateSource(source, new AbortController().signal),
      ).toBe(true);
      expect(services.resolveSource(source)).toMatchObject({
        sourceKind: 'generated_artifact',
        sourceId: 'uncited-turn',
      });
      expect(JSON.stringify(requests)).not.toContain('private-turn');
      expect(JSON.stringify(requests)).not.toContain('uncited-turn');
      expect(result.questions[0]?.generatedArtifactContext).toHaveLength(2);
      expect(
        await generated.validate([source], new AbortController().signal),
      ).toBe(true);
      const records = createRecordRepository(connection.database);
      await records.put('appointment', prepared.appointment);
      const saved = await saveVisitQuestionRoute(
        {
          appointment: prepared.appointment,
          questions: assignFixtureQuestionIds(result.questions),
          caveats: [],
          expectedSavedQuestions: [],
          resolveSource: services.resolveSource,
          validateGeneratedArtifact: async (reference, signal) =>
            generated.validate([reference], signal),
        },
        async () => ({
          prepareUpcomingVisitQuestionContext: async options => {
            const evidence = {
              batch: { items: [], coverage: [], conflicts: [] },
              metadataByCitation: new Map(),
              memoryStatus: 'no_matching_current_memory' as const,
            };
            const revalidateEvidence = async (
              items: (typeof result.questions)[number]['citations'],
            ) =>
              (
                await Promise.all(
                  items.map(item =>
                    options.validateGeneratedArtifact!(item, {} as never),
                  ),
                )
              ).every(Boolean);
            return {
              ...prepared,
              evidence,
              revalidateEvidence,
              saveReviewedQuestions: (
                reviewed: readonly import('../../../agent/visitQuestions/taskContract').VisitQuestionCandidate[],
              ) =>
                saveReviewedVisitQuestions({
                  appointmentId: prepared.appointment.id,
                  expectedSavedQuestions: [],
                  expectedAppointmentRevision: visitAppointmentRevision(
                    prepared.appointment,
                  ),
                  questions: reviewed,
                  evidence,
                  repository: records,
                  now: '2026-10-07T04:00:00.000Z',
                  revalidateEvidence,
                }),
            } as never;
          },
        }),
      );
      expect(saved.questions).toHaveLength(3);
      const questionId = 'synthetic-question-0';
      expect(await records.get('visit_question', questionId)).toMatchObject({
        generatedArtifactSources: expect.arrayContaining([
          expect.objectContaining({
            kind: 'generated_conversation',
            id: 'private-turn',
          }),
          expect.objectContaining({
            kind: 'generated_conversation',
            id: 'uncited-turn',
          }),
        ]),
      });
      const kept = await records.get('visit_question', questionId);
      await storage.deleteSession('session');
      expect(await records.get('visit_question', questionId)).toEqual(kept);
      await storage.deleteSession('uncited-session');
      expect(
        await generated.validate([source], new AbortController().signal),
      ).toBe(false);
      expect(await records.get('visit_question', questionId)).toEqual(kept);
    });
  },
);
