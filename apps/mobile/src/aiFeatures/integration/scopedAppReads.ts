import {
  isWithinLocalDays,
  type EvidenceSearchRequest,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  readOutsideConsent,
  type DeclaredResultTool,
} from '../../conversationTools/declaredToolResults';
import { appDataReads } from '../../conversationTools/appDataReads';
import { conversationSettingsPermissions } from '../../agent/execution/conversationSettingsPermissions';
import { scopedEvidenceItems } from './evidenceItemScope';
import { stableJson } from './evidenceUtils';

type Owner = Pick<
  MultiAgentWorkflowOptions,
  'execution' | 'provider' | 'tools' | 'revalidateEvidence'
>;
type Kind = EvidenceSearchTool['sourceKind'];
const policies = new Map<string, Kind>([
  [appDataReads.memory, 'reviewed_memory'],
  [appDataReads.generated, 'generated_artifact'],
  [appDataReads.conversation, 'generated_artifact'],
  [appDataReads.research, 'generated_artifact'],
  [appDataReads.personalSource, 'personal_record'],
  [appDataReads.memorySource, 'reviewed_memory'],
]);

function withinSourceIds(
  requested: EvidenceSearchRequest['allowedScope']['sourceIds'],
  allowed: EvidenceSearchRequest['allowedScope']['sourceIds'],
) {
  return (
    !allowed ||
    (Array.isArray(requested) && requested.every(id => allowed.includes(id)))
  );
}

function withinTimeRange(
  requested: EvidenceSearchRequest['allowedScope']['timeRange'],
  allowed: EvidenceSearchRequest['allowedScope']['timeRange'],
) {
  if (!requested) return !allowed;
  const from = Date.parse(requested.fromInclusive);
  const to = Date.parse(requested.toExclusive);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return false;
  if (!allowed) return true;
  const allowedFrom = Date.parse(allowed.fromInclusive);
  const allowedTo = Date.parse(allowed.toExclusive);
  return (
    Number.isFinite(allowedFrom) &&
    Number.isFinite(allowedTo) &&
    from >= allowedFrom &&
    to <= allowedTo
  );
}

/** A request may leave the days out. It may never name a day the execution did not. */
function withinLocalDays(
  { localDays }: EvidenceSearchRequest['allowedScope'],
  allowed: EvidenceSearchRequest['allowedScope'],
) {
  return (
    !localDays ||
    !allowed.timeRange ||
    (isWithinLocalDays(localDays.first, allowed.localDays) &&
      isWithinLocalDays(localDays.last, allowed.localDays))
  );
}

// A parent result and its underlying record are separate capabilities.
// This is an upper bound on local retrieval, never approval to transmit it.
// The execution port still authorizes each exact outbound payload.
function admitted(
  owner: Owner,
  tool: EvidenceSearchTool,
  kind: Kind,
  needsParent: boolean,
) {
  const { execution, provider } = owner;
  const scope = execution.consentScope;
  if (
    !scope ||
    !execution.operationRunId.trim() ||
    provider.id !== execution.providerId ||
    !provider.capabilities.inputTypes.includes('text') ||
    tool.execution !== 'local_read_only' ||
    tool.sourceKind !== kind ||
    tool.prepareAuthorizedSearch ||
    tool.additionalModelCalls
  )
    return false;
  const required =
    kind === 'reviewed_memory'
      ? 'reviewed_memory'
      : kind === 'personal_record'
        ? 'health_records'
        : 'generated_artifacts';
  return conversationSettingsPermissions.some(
    row =>
      row.purpose === scope.purpose &&
      row.policyVersion === scope.policyVersion &&
      row.dataCategories.includes(required) &&
      scope.dataCategories.includes(required) &&
      row.sourceKinds.includes(kind) &&
      execution.allowedScope.sourceKinds.includes(kind) &&
      (!needsParent ||
        (row.dataCategories.includes('generated_artifacts') &&
          scope.dataCategories.includes('generated_artifacts') &&
          row.sourceKinds.includes('generated_artifact') &&
          execution.allowedScope.sourceKinds.includes('generated_artifact'))),
  );
}

export function bindScopedAppReads(
  owner: Owner,
): readonly EvidenceSearchTool[] {
  const { execution, provider, revalidateEvidence } = owner;
  const identity = () =>
    stableJson([
      // The runtime also supports guided request_evidence on text providers.
      provider.capabilities.toolCalling,
      execution.operationRunId,
      execution.providerId,
      execution.modelId,
      execution.recipient,
      execution.remoteProcessing,
      execution.consentScope,
      execution.allowedScope,
    ]);
  const initial = identity();
  return owner.tools.flatMap(tool => {
    const id = tool.id;
    const kind = policies.get(id);
    if (!kind) return [tool];
    const needsParent =
      id === appDataReads.personalSource || id === appDataReads.memorySource;
    if (!admitted(owner, tool, kind, needsParent)) return [];
    const name = tool.id;
    const search = tool.search;
    const parse = tool.parseInput;
    const bound: EvidenceSearchTool = {
      ...tool,
      async search(request, runtime) {
        const signal = request.signal;
        const requestIdentity = () =>
          stableJson([
            request.operationKey,
            request.input,
            request.allowedScope,
            request.resultLimit,
            request.maxPayloadBytes,
            request.executionLimits,
          ]);
        const key = requestIdentity();
        const current = () =>
          !signal.aborted &&
          signal === request.signal &&
          owner.execution === execution &&
          owner.provider === provider &&
          owner.revalidateEvidence === revalidateEvidence &&
          initial === identity() &&
          request.operationRunId === execution.operationRunId &&
          key === requestIdentity() &&
          tool.parseInput === parse &&
          request.allowedScope.sourceKinds.includes(kind) &&
          request.allowedScope.sourceKinds.every(source =>
            execution.allowedScope.sourceKinds.includes(source),
          ) &&
          // Narrowing sourceIds/timeRange inside execution.allowedScope is allowed;
          // omitting or widening an execution bound is rejected.
          withinSourceIds(
            request.allowedScope.sourceIds,
            execution.allowedScope.sourceIds,
          ) &&
          withinTimeRange(
            request.allowedScope.timeRange,
            execution.allowedScope.timeRange,
          ) &&
          withinLocalDays(request.allowedScope, execution.allowedScope) &&
          tool.id === name &&
          tool.search === search &&
          admitted(owner, tool, kind, needsParent);
        if (!current() || !tool.parseInput(request.input) || !current())
          throw new Error('Local evidence permission unavailable.');
        const result = await search.call(tool, request, runtime);
        if (!current()) throw new Error('Local evidence owner retired.');
        if ('status' in result) return result;
        // Do not release a stale alias, a different source class or a batch that
        // changed while its owning registry was checking the original revisions.
        const stamp = stableJson(result);
        if (
          scopedEvidenceItems(result.items, request, kind).length !==
            result.items.length ||
          result.items.some(
            item =>
              !item.sourceId ||
              !item.evidenceId ||
              !item.sourceRevision ||
              !item.evidenceRevision,
          ) ||
          (result.items.length &&
            !(await revalidateEvidence(result.items, signal))) ||
          !current() ||
          stamp !== stableJson(result)
        )
          throw new Error('Local evidence references retired.');
        return result;
      },
    };
    return [bound];
  });
}

/** The same reads, and the ones this request's consent does not cover: those
 * stay listed and answer that they are outside consent. */
export function bindScopedAppReadsWithResults(
  owner: Owner & {
    readonly declaredResultTools?: readonly DeclaredResultTool[];
  },
) {
  const tools = bindScopedAppReads(owner);
  const bound = new Set(tools.map(tool => tool.id));
  return {
    tools,
    declaredResultTools: [
      ...(owner.declaredResultTools ?? []),
      ...owner.tools
        .filter(tool => !bound.has(tool.id))
        .flatMap(tool => readOutsideConsent(tool) ?? []),
    ],
  };
}
