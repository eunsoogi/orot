import '../../../../test-support/mocks/memoryDatabase';
import { providerSuccess } from '@orot/model-runtime';
import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import {
  publicSearchSettingsPermissions,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from '../../../agent/execution/settingsConsentCatalog';
import { settingsConsentRecipient } from '../../../agent/execution/settingsConsentRecipient';
import { t } from '../../../i18n';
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
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';

const databases: SqlDatabase[] = [];
afterEach(async () => {
  jest.restoreAllMocks();
  for (const database of databases.splice(0)) await database.closeAsync?.();
});

type WebGrant = 'current' | 'missing' | 'withdrawn' | 'wrong-recipient';

/** Use the app's real Settings authorizer and a synthetic durable row. A
 * fixture's always-allow mock is not a current witness for Disease search. */
function diseaseWebSettings(
  selected: ReturnType<typeof publicEvidenceFixture>['selected'],
  grantState: WebGrant,
) {
  const recipient = settingsConsentRecipient(selected.provider.id);
  if (!recipient) throw Error('Synthetic selection has no public recipient.');
  const identity = {
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: t('externalMedicalEvidence.publicSearchRecipient', {
      recipient,
    }),
    authorityGeneration: 'synthetic-web-settings',
    credentialEpoch: 'synthetic-web-epoch',
  };
  const owner = {
    slot: 'conversation' as const,
    domain: 'public-web' as const,
    identity,
    isCurrent: () => true,
  };
  let reads = 0;
  const readGrant = jest.fn(async () => {
    reads++;
    if (grantState === 'missing' || (grantState === 'withdrawn' && reads > 1))
      return null;
    return {
      version: 1 as const,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity:
        grantState === 'wrong-recipient'
          ? { ...identity, recipient: 'Other synthetic recipient' }
          : identity,
      permissions: [publicSearchSettingsPermissions.web],
    };
  });
  const port = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: async request =>
      request.consentScope?.purpose === 'public_web_search' ? owner : null,
    readGrant,
  });
  markSettingsOnlyExecutionConsent(port);
  const authorize = jest.spyOn(port, 'authorize');
  return { port, authorize, readGrant, identity };
}

// Build real orchestration with synthetic provider ports and an isolated local database.
export function workflowFixture(
  allowWeb = true,
  diseaseRunner?: typeof runDiseaseHypothesisAnalysis,
  diseaseWebGrant?: WebGrant,
) {
  const run = publicEvidenceFixture();
  // Keep the real deletion guard and SQL reads; only replace the native database-opening port.
  const database = createDatabase();
  databases.push(database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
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
            name: 'local-reviewed-memory',
            arguments: { query: 'Public concept' } as JsonObject,
          },
        ],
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
      )
    : undefined;
  const services = createAiFeatureServices(settings?.port ?? run.consent, {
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
    loadLocalData: async () => localData([memoryRecord(1)]).data,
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
