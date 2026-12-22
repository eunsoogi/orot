import {
  syntheticPlanCatalog,
  syntheticPlanCredential,
} from './syntheticPlanCatalog';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
  passThroughRag,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { providerSuccess } from '@orot/model-runtime';
import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import type { EvidenceReference } from '@orot/agent-runtime';
import { diseaseWebSettings, type WebGrant } from './diseaseWebSettingsFixture';
import * as openAI from '../../../providers/openai';
import { createAiFeatureServices } from '../featureServices';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import {
  apple,
  localData,
  memoryRecord,
  selectionStore,
} from './featureServiceFixtures';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { createDatabase } from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import type { SqlDatabase } from '@orot/storage';
let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);

const databases: SqlDatabase[] = [];
afterEach(async () => {
  jest.restoreAllMocks();
  mockDatabase = undefined;
  for (const database of databases.splice(0)) await database.closeAsync?.();
});
// Build real orchestration with synthetic provider ports and an isolated local database.
export function workflowFixture(
  allowWeb = true,
  diseaseRunner?: typeof runDiseaseHypothesisAnalysis,
  diseaseWebGrant?: WebGrant,
  allowSyntheticModel = false,
  allowMedical = false,
) {
  const run = publicEvidenceFixture();
  // Keep the real deletion guard and SQL reads; only replace the native database-opening port.
  const database = createDatabase();
  databases.push(database);
  mockDatabase = database;
  let turn = 0;
  let publicReference: EvidenceReference | undefined;
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    turn++;
    if (turn === 1)
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: `call-${turn}`,
            name: allowSyntheticModel
              ? appDataReads.documents
              : 'local-reviewed-memory',
            arguments: {
              query: allowSyntheticModel ? '검사 결과' : 'Public concept',
            } as JsonObject,
          },
        ],
      });
    if (allowSyntheticModel)
      return providerSuccess({
        text: JSON.stringify({
          type: 'result',
          value: {
            hypotheses: [
              {
                title: '검사 결과 검토',
                summary: '공복혈당 101 mg/dL이 기록되어 있어요.',
                uncertainty: '이 검사값만으로 현재 경과를 알 수 없어요.',
                supportingEvidence: ['e1'],
                contraryEvidence: [],
                missingData: [],
              },
            ],
          },
          citations: ['e1'],
        }),
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    const citations: string[] = request.messages.flatMap(message => {
      if (
        message.role !== 'tool' ||
        !message.result ||
        typeof message.result !== 'object' ||
        Array.isArray(message.result)
      )
        return [];
      const value = message.result as Record<string, unknown>;
      // Current conversation bodies live in task messages; tool receipts retain citation IDs.
      return Array.isArray(value.evidenceIds)
        ? value.evidenceIds.filter((id): id is string => typeof id === 'string')
        : [];
    });
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: '저장 메모와 공개 웹자료를 함께 참고했어요.',
        },
        citations: [
          ...citations,
          ...(publicReference ? [publicReference.evidenceId] : []),
        ],
      }),
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const provider = {
    ...run.selected.provider,
    capabilities: {
      ...run.selected.provider.capabilities,
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate,
  };
  jest.spyOn(openAI, 'createOpenAIPlanProvider').mockReturnValue(provider);
  if (!allowWeb)
    run.authorize.mockImplementation(async request =>
      request.consentScope?.purpose === 'public_web_search'
        ? 'renewal_required'
        : 'authorized',
    );
  const literature = { search: jest.fn() };
  const settings = diseaseRunner
    ? diseaseWebSettings(
        run.selected,
        diseaseWebGrant ?? (allowWeb ? 'current' : 'missing'),
        allowMedical,
      )
    : undefined;
  let executionConsent: ExecutionConsentPort = settings?.port ?? run.consent;
  if (settings && allowSyntheticModel) {
    const isModel = (
      request: Parameters<ExecutionConsentPort['authorize']>[0],
    ) =>
      request.consentScope?.purpose !== 'public_web_search' &&
      request.consentScope?.purpose !== 'public_medical_search';
    executionConsent = {
      authorize: request =>
        isModel(request)
          ? Promise.resolve('authorized')
          : settings.port.authorize(request),
      isAuthorizationCurrent: request =>
        isModel(request) ||
        settings.port.isAuthorizationCurrent?.(request) === true,
    };
    markSettingsOnlyExecutionConsent(executionConsent);
  }
  const local = localData([memoryRecord(1)]).data;
  const preparedDocument = (async () => {
    if (!allowSyntheticModel) return local;
    await prepareBorrowedDatabase(database);
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(),
      '2035-02-20T00:00:00+09:00',
    );
    return {
      ...local,
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      rag: passThroughRag,
    };
  })();
  if (!diseaseRunner) {
    syntheticPlanCredential();
    syntheticPlanCatalog('synthetic', () => [
      { slug: 'gpt-6-luna', displayName: 'GPT-6-Luna' },
    ]);
  }
  const services = createAiFeatureServices(executionConsent, {
    selectedAi: {
      selectionStore: selectionStore(run.selected.selection),
      loadAppleOption: async () => apple,
      chatGPTServices: {
        listAccounts: async () => [
          {
            issuedClientID: 'synthetic',
            requiresSignIn: false,
            hasDirectPlanAccess: true,
          },
        ],
        listModels: async () =>
          providerSuccess([
            { id: provider.id, slug: 'gpt-6-luna', displayName: 'GPT-6-Luna' },
          ]),
        signIn: jest.fn(),
        signOut: jest.fn(),
        cancelSignIn: jest.fn(),
      },
    },
    loadLocalData: () => preparedDocument,
    externalEvidence: literature,
    diseaseRunner,
    ragRunner: async (options, invocation) => {
      expect(options.workflow.execution.budget.executionLimits).toBe(
        'unbounded',
      );
      publicReference = options.publicEvidence?.items[0]
        ? referenceOnly(options.publicEvidence.items[0])
        : undefined;
      return runRagConversationTurn(options, invocation);
    },
  });
  return { ...run, generate, literature, services, settings };
}
