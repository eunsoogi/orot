import {
  providerSuccess,
  type PublicWebSearch,
  type ToolCall,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { AppState } from 'react-native';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  createReportModel,
  type ReportRoute,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { publicResponse } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { stopControl } from '../../aiFeatures/integration/testSupport/silentReply';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { createHealthContextReader } from '../../healthEvidence/healthContext/reader';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { streamKey } from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { readOverviewPossibilitySelection } from '../../routes/overview/readOverviewPossibilitySelection';
import { installProtection } from '../../routes/overview/testSupport/overviewPossibilityFixture';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { runRagConversationTurn } from '../service';
import { answer } from './structuredPossibilityReportFixture';

export type RouteEntry = 'shortcut' | 'button' | 'typed';
export const routeEntries: readonly RouteEntry[] = [
  'shortcut',
  'button',
  'typed',
];
const typedQuestion = '최근 기록을 바탕으로 질병 가능성 보고서를 작성해 줘.';

function entryOptions(entry: RouteEntry, question?: string) {
  const typed = entry === 'typed';
  return {
    question:
      question ??
      (typed ? typedQuestion : conversationIntentRequests.possibilities),
    inputOrigin: typed ? ('composer' as const) : ('shortcut' as const),
    context: {
      intent: 'possibilities' as const,
      entryKey: 'synthetic',
      ...(typed ? { typedPossibilityReport: true as const } : {}),
    },
  };
}

function evidenceIdFromBody(body: string, preferLast = false) {
  const matches = [
    ...body.matchAll(/\\?"evidenceId\\?"\s*:\s*\\?"([^"\\]+)\\?"/gu),
  ].map(m => m[1]!);
  return preferLast ? matches.at(-1) : matches[0];
}

export async function runPossibilityOnRoute(
  route: ReportRoute,
  entry: RouteEntry,
  mode: 'partial' | 'outage' | 'explicit-pubmed' | 'web',
) {
  return withReopenableDatabase(async conn => {
    const database = conn.database;
    const repo = createRecordRepository(database);
    const at = '2026-10-02T10:00:00Z';
    await repo.put('health_observation', {
      ...reportObservation,
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
    });
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
    const artifacts = createConversationArtifactStorage(database);
    const sessionId = `session-${route}-${entry}-${mode}`;
    const turnId = `turn-${route}-${entry}-${mode}`;
    const createdAt = '2026-10-05T00:00:00.000Z';
    await artifacts.createSession(
      sessionId,
      await artifacts.currentGeneration(),
    );
    const { question, inputOrigin, context } = entryOptions(
      entry,
      mode === 'explicit-pubmed'
        ? 'PubMed에서 관련 문헌을 찾아 보고서를 만들어 줘.'
        : undefined,
    );
    await artifacts.startRequest({
      id: turnId,
      sessionId,
      sessionVersion: 0,
      question,
      createdAt,
    });
    jest
      .spyOn(voiceSettingsStore, 'responsesCredentials')
      .mockResolvedValue(streamKey);
    let calledTool = false;
    let calledLiterature = false;
    const model = await createReportModel(route, (body): string | ToolCall => {
      if (body.includes('Pick one available read using only its exact name')) {
        if (!calledTool && body.includes('local-health-context'))
          return JSON.stringify({ tool: 'local-health-context' });
        if (
          (mode === 'outage' || mode === 'explicit-pubmed') &&
          !calledLiterature &&
          body.includes('europe-pmc-publication-search')
        )
          return JSON.stringify({ tool: 'europe-pmc-publication-search' });
        if (
          mode === 'web' &&
          !calledLiterature &&
          body.includes('public-web-search')
        )
          return JSON.stringify({ tool: 'public-web-search' });
        return JSON.stringify({ decision: 'ready_to_finalize' });
      }
      if (!calledTool) {
        calledTool = true;
        return {
          id: 'call-health',
          name: 'local-health-context',
          arguments: {
            topics: ['measurements'],
            window: {
              fromInclusive: '2026-10-01T00:00:00Z',
              toExclusive: '2026-10-05T00:00:00Z',
              timeZone: 'UTC',
            },
          },
        };
      }
      if (
        (mode === 'outage' || mode === 'explicit-pubmed') &&
        !calledLiterature
      ) {
        calledLiterature = true;
        return {
          id: 'call-lit',
          name: 'europe-pmc-publication-search',
          arguments: { topics: ['sleep'] },
        };
      }
      if (mode === 'web' && !calledLiterature) {
        calledLiterature = true;
        return {
          id: 'call-web',
          name: 'public-web-search',
          arguments: { topics: ['sleep'] },
        };
      }
      const id = evidenceIdFromBody(body, mode === 'web');
      const value = {
        answerKind: 'grounded',
        answer,
        ...(mode === 'partial' ? { completion: 'partial' } : {}),
        ...(body.includes('supportingEvidenceIds')
          ? { supportingEvidenceIds: [id!] }
          : {}),
      };
      return JSON.stringify(
        body.includes('supportingEvidenceIds')
          ? { type: 'result', value }
          : { type: 'result', value, citations: [id!] },
      );
    });
    const searchPublicWeb: PublicWebSearch = async () =>
      providerSuccess(publicResponse);
    const provider =
      mode === 'web'
        ? Object.assign(model.provider, { searchPublicWeb })
        : model.provider;
    const baseData = localData([]).data;
    const data = {
      ...baseData,
      readHealthContext: createHealthContextReader(database),
      repository: { ...baseData.repository, readRecord: repo.get.bind(repo) },
      openConversationArtifactStorage: async () => artifacts,
    };
    const send = createRagConversationService({
      selectedAi: async () =>
        selectedTextProvider(provider, model.remote, model.modelId),
      consent: { authorize: async () => 'authorized' },
      queryConsent: { authorize: async () => 'authorized' },
      externalEvidence: { search: async () => ({ status: 'unavailable' }) },
      loadLocalData: async () => data,
      registry: new LocalEvidenceReferenceRegistry(),
      ragRunner: runRagConversationTurn,
    });
    const outcome = await send(
      question,
      [],
      stopControl().signal,
      {
        inputOrigin,
        retentionRequestId: turnId,
        retentionSession: { id: sessionId, version: 0 },
        onRetentionCandidate: async (candidate, signal) =>
          artifacts.append(
            {
              ...candidate,
              id: turnId,
              sessionId,
              createdAt,
              status: candidate.status ?? 'complete',
            },
            signal,
          ),
      },
      context,
    );
    conn.reopen();
    const stored = await createConversationArtifactStorage(conn.database).read(
      turnId,
    );
    let shownOnScreen = false;
    if (mode === 'web' && stored) {
      const prev = AppState.currentState;
      AppState.currentState = 'active';
      installProtection();
      const db = guardedNativeDatabase(conn.database);
      const owner = new AbortController();
      try {
        const detail = await readOverviewPossibilitySelection({
          database: db,
          activeLease: { id: sessionId, version: 0 },
          stamp: undefined,
          signal: owner.signal,
          isCurrentDatabase: value => value === db,
          retireSelection: jest.fn(),
          overviewContinuity: { owns: value => value === db },
        });
        shownOnScreen = Boolean(
          detail?.conversationPossibility?.sections[0]?.content.includes(
            answer.observations,
          ),
        );
      } finally {
        owner.abort();
        AppState.currentState = prev;
      }
    }
    return { outcome, stored, shownOnScreen };
  });
}
