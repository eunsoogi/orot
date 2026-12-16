import type {
  EvidenceSearchRequest,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import type { JsonObject, ToolCall } from '@orot/model-runtime';
import { fixture as evidence } from '../../../../../packages/agent-runtime/__tests__/langchain-evidenceTool-fixtures';
import { baseConversationPermissions } from '../../agent/execution/conversationSettingsPermissions';
import { createSettingsConsentAuthorization } from '../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION as catalogVersion } from '../../agent/execution/settingsConsentCatalog';
import type { SettingsConsentGrant } from '../../agent/execution/settingsConsentGrant';
import { conversationWorkflowEvidenceCache } from '../../aiFeatures/integration/conversationWorkflowEvidenceCache';
import { evidenceConsentScope } from '../../aiFeatures/integration/evidenceConsentScope';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { noIO } from '../../aiFeatures/integration/testSupport/conversationToolOfferRequests';
import { appDataReads } from '../../conversationTools/appDataReads';
import { createHealthContextTool } from '../../conversationTools/healthContextTool';
import { freshGuidedLookup, guidedReadOptions } from '../guidedLookupTask';
import { fixture } from './conversationEnvelopeFixtures';
import { periodLookupTransport, type Route } from './periodLookupTransport';

export const question = '최근 2주 수면 기록을 일별로 알려 주세요.';
export const relative = {
  period: { mode: 'duration', recent: { count: 2, unit: 'weeks' } },
  topics: ['sleep'],
  detail: 'daily',
};
export const proposal = (args: JsonObject, id = 'corrected'): ToolCall => ({
  name: appDataReads.health,
  id,
  arguments: args,
});
export const rejected = proposal(
  { ...relative, detail: 'private-invalid' },
  'private-id',
);

function settings(providerId: string) {
  const selection = {
    providerId,
    modelId: 'synthetic-model',
    recipient: 'Synthetic selected model',
  };
  const identity = {
    ...selection,
    authorityGeneration: 'synthetic-owner',
    credentialEpoch: 'synthetic-epoch',
  };
  const owner = {
    slot: 'conversation' as const,
    domain: 'model' as const,
    identity,
    isCurrent: () => true,
  };
  const resolveOwner = jest.fn(
    async (_request: OutboundProcessingRequest) => owner,
  );
  const grant: SettingsConsentGrant = {
    version: 1,
    identity,
    catalogVersion,
    permissions: baseConversationPermissions.filter(
      row =>
        row.purpose === 'record_conversation' &&
        row.policyVersion === 'local-records-v1',
    ),
  };
  const readGrant = jest.fn(
    async (): Promise<SettingsConsentGrant | null> => grant,
  );
  const consent = createSettingsConsentAuthorization({
    catalogVersion,
    resolveOwner,
    readGrant,
  });
  return { consent, resolveOwner, readGrant, owner, grant, selection };
}

export function periodLookupWorkflow(
  route: Route,
  calls: readonly ToolCall[] = [rejected, proposal(relative)],
  request = question,
  ungroundedOpening = false,
) {
  const { provider, wires, cancelled } = periodLookupTransport(
    route,
    calls,
    ungroundedOpening,
  );
  const permissions = settings(provider.id);
  const { batch } = evidence();
  const search = jest.fn(async (_request: EvidenceSearchRequest) => batch);
  const health = createHealthContextTool(
    noIO,
    new LocalEvidenceReferenceRegistry(),
    'rag',
  );
  const base = fixture().options;
  const workflow = {
    ...base.workflow,
    provider,
    consent: permissions.consent,
    tools: [{ ...health, search }],
    execution: {
      ...base.workflow.execution,
      ...permissions.selection,
      remoteProcessing: route !== 'Apple Intelligence',
      allowedScope: { sourceKinds: ['personal_record' as const] },
      consentScope: evidenceConsentScope({
        purpose: 'record_conversation',
        generatedArtifacts: false,
        external: false,
        publicWeb: false,
      }),
      budget: {
        ...base.workflow.execution.budget,
        // A stopped opening answer is one more model call.
        maxModelCalls: ungroundedOpening ? 4 : 3,
        maxToolCalls: 1,
        maxPayloadBytes: 65536,
      },
    },
  };
  const task = freshGuidedLookup({
    ...base,
    question: request,
    workflow,
    authoredCurrentRequest: true,
    entryIntent: 'conversation',
  });
  const run = conversationWorkflowEvidenceCache({
    ...workflow,
    ...guidedReadOptions(task, workflow),
    task,
    request,
    context: { previousConversation: 'private-history' },
    initialEvidence: { items: [], coverage: [], conflicts: [] },
  });
  return { run, wires, cancelled, search, ...permissions };
}
