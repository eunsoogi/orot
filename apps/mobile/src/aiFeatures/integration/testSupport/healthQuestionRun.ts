import type { SqlDatabase } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextWindow,
} from '../../../healthEvidence/healthContext/types';
import * as appleContext from '../../../providers/reportNativeContext';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { answer as reportSections } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  conversationIntentRequests,
  type ConversationEntryContext,
} from '../conversationIntent';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { ownOverviewPossibilityShortcut } from '../overviewConsultedPossibilityOwner';
import { createRagConversationService } from '../ragConversationService';
import { returnedEvidence } from './externalVisitRun';
import { localData } from './featureServiceFixtures';
import {
  createReportModel,
  isAppleRoute,
  type ReportRoute,
} from './reportRoutes';

export const healthQuestions = {
  Conversation: undefined,
  'Disease Possibility in Conversation': {
    intent: 'possibilities',
    entryKey: 'synthetic',
  },
  'Disease Possibility from At a Glance': {
    intent: 'possibilities',
    entryKey: 'conversation-choice:1',
    directOverviewPossibilityRequest: true,
  },
} as const satisfies Record<string, ConversationEntryContext | undefined>;

/** Ask one question about the stored health records with one selected model.
 * The model reads every topic and then answers. Returns its request bodies.
 * `repeat` writes a sentence of the answer from the material it received. */
export async function askAboutHealth(
  database: SqlDatabase,
  route: ReportRoute,
  kind: keyof typeof healthQuestions,
  window: HealthContextWindow,
  repeat?: (body: string) => string,
) {
  const entry = healthQuestions[kind];
  const model = await createReportModel(route, (body, index) => {
    if (!index)
      return {
        id: 'health-read',
        name: appDataReads.health,
        arguments: { topics: [...HEALTH_CONTEXT_TOPICS] },
      };
    // A model with little context first confirms that it has read enough.
    const ready = 'ready_to_finalize';
    if (body.includes(ready)) return JSON.stringify({ decision: ready });
    const id = returnedEvidence(body);
    const repeated = repeat?.(body);
    return JSON.stringify(
      entry
        ? {
            type: 'result',
            value: {
              answerKind: 'grounded',
              answer: repeated
                ? { ...reportSections, observations: repeated }
                : reportSections,
              supportingEvidenceIds: [id],
            },
          }
        : {
            type: 'result',
            value: {
              answerKind: 'grounded',
              answer: repeated ?? '합성 답변이에요.',
              a2uiFrames: [],
            },
            citations: [id],
          },
    );
  });
  const selected = selectedTextProvider(
    model.provider,
    model.remote,
    model.modelId,
  );
  // The app lets the Apple SDK decide what fits only for its own instances.
  if (isAppleRoute(route))
    jest.spyOn(appleContext, 'reportNativeContext').mockReturnValue({
      capabilities: model.provider.capabilities,
      providerId: model.provider.id,
      modelId: model.modelId,
      route,
    });
  const lease = { id: 'health-session', version: 0 };
  const send = createRagConversationService({
    selectedAi: async () => selected,
    consent: { authorize: async () => 'authorized' },
    queryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: async () => ({ status: 'empty' as const }) },
    loadLocalData: async () => ({
      ...localData([]).data,
      readHealthContext: createHealthContextReader(database),
      resolveHealthContextWindow: async () => window,
    }),
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  const outcome = await ownOverviewPossibilityShortcut(
    send,
    1,
    lease,
    () => true,
  )(
    entry ? conversationIntentRequests.possibilities : '기록을 확인해 주세요.',
    [],
    new AbortController().signal,
    {
      inputOrigin: entry ? 'shortcut' : 'composer',
      retentionRequestId: 'health-request',
      retentionSession: lease,
    },
    entry,
  );
  return { outcome, bodies: model.bodies };
}
