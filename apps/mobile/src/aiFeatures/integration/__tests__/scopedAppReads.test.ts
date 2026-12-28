import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import type {
  EvidenceSearchTool,
  EvidenceSearchRequest,
} from '@orot/agent-runtime';
import { appDataReads as reads } from '../../../conversationTools/appDataReads';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../../agent/evidenceWorkflowBudget';
import { settingsGrantCoversRequest } from '../../../agent/execution/settingsConsentGrant';
import { conversationSettingsPermissions } from '../../../agent/execution/conversationSettingsPermissions';
import { bindScopedAppReads } from '../scopedAppReads';
import { evidenceConsentScope } from '../evidenceConsentScope';

const cases = [
  [reads.memory, 'reviewed_memory'],
  [reads.generated, 'generated_artifact'],
  [reads.conversation, 'generated_artifact'],
  [reads.research, 'generated_artifact'],
  [reads.personalSource, 'personal_record'],
  [reads.memorySource, 'reviewed_memory'],
] as const;
function fixture(id: string, sourceKind: EvidenceSearchTool['sourceKind']) {
  const provider = new InMemoryFakeLanguageModelProvider();
  const item = { ...reference, sourceKind, content: 'synthetic' };
  const batch = { items: [item], coverage: [], conflicts: [] };
  const search = jest.fn(async () => batch);
  const tool: EvidenceSearchTool = {
    id,
    sourceKind,
    execution: 'local_read_only',
    description: 'Synthetic read',
    inputSchema: {},
    parseInput: () => ({}),
    search,
  };
  const controller = new AbortController();
  const scope = evidenceConsentScope({
    purpose: 'record_conversation',
    generatedArtifacts: true,
    external: false,
    publicWeb: false,
  });
  const execution = {
    providerId: provider.id,
    modelId: 'model',
    recipient: 'recipient',
    remoteProcessing: true,
    operationRunId: 'operation',
    consentScope: scope,
    allowedScope: {
      sourceKinds: [
        'generated_artifact',
        'reviewed_memory',
        'personal_record',
      ] as const,
    },
    budget: EVIDENCE_WORKFLOW_BUDGET,
  };
  const validate = jest.fn(async () => true);
  const owner = {
    provider,
    execution,
    tools: [tool],
    revalidateEvidence: validate,
  };
  const request: EvidenceSearchRequest = {
    operationRunId: execution.operationRunId,
    operationKey: 'query',
    input: {},
    allowedScope: { sourceKinds: [sourceKind] },
    signal: controller.signal,
    resultLimit: 1,
    maxPayloadBytes: 2048,
  };
  return {
    owner,
    request,
    controller,
    search,
    batch,
    validate,
    scope,
    read: () => bindScopedAppReads(owner)[0]!,
  };
}

describe.each(cases)('%s', (id, kind) => {
  test('allows only the owning operation and validates the returned evidence', async () => {
    const { read, request, batch, validate, search } = fixture(id, kind);
    const tool = read();
    await expect(
      tool.search({ ...request, operationRunId: 'another' }),
    ).rejects.toThrow();
    expect(search).not.toHaveBeenCalled();
    await expect(tool.search(request)).resolves.toEqual(batch);
    expect(validate).toHaveBeenCalledWith(batch.items, request.signal);
    validate.mockResolvedValue(false);
    await expect(tool.search(request)).rejects.toThrow('references retired');
  });
  test('rejects a mismatched source kind or a widened time window', async () => {
    const { owner, batch, request, read, search } = fixture(id, kind);
    const range = {
      fromInclusive: '2030-01-01T00:00:00Z',
      toExclusive: '2030-01-02T00:00:00Z',
    };
    const withScope = (extra: Partial<EvidenceSearchRequest['allowedScope']>) =>
      bindScopedAppReads({
        ...owner,
        execution: {
          ...owner.execution,
          allowedScope: { ...owner.execution.allowedScope, ...extra },
        },
      })[0]!;
    const limited = withScope({ timeRange: range });
    const scopedSources = withScope({ sourceIds: ['a', 'b'] });
    const subRange = {
      fromInclusive: '2030-01-01T01:00:00Z',
      toExclusive: '2030-01-01T02:00:00Z',
    };
    const readPeriod = (
      period: Partial<EvidenceSearchRequest['allowedScope']>,
    ) =>
      limited.search({
        ...request,
        allowedScope: { ...request.allowedScope, ...period },
      });
    await expect(limited.search(request)).rejects.toThrow();
    // The execution named no days, so a read may not bring its own.
    const localDays = { first: '2030-01-01', last: '2030-01-01' };
    await expect(readPeriod({ timeRange: range, localDays })).rejects.toThrow(
      'unavailable',
    );
    expect(search).not.toHaveBeenCalled();
    await expect(readPeriod({ timeRange: range })).rejects.toThrow(
      'references retired',
    );
    await expect(scopedSources.search(request)).rejects.toThrow('unavailable');
    await expect(
      scopedSources.search({
        ...request,
        allowedScope: { ...request.allowedScope, sourceIds: ['a', 'c'] },
      }),
    ).rejects.toThrow('unavailable');
    batch.items[0]!.effectiveTime = '2030-01-01T01:30:00Z';
    await expect(readPeriod({ timeRange: subRange })).resolves.toEqual(batch);
    batch.items[0]!.sourceKind = 'external_medical';
    await expect(read().search(request)).rejects.toThrow('references retired');
  });
  test('withholds the descriptor for Daily, an absent category, or an external handler', () => {
    const { owner, scope, search } = fixture(id, kind);
    const { execution } = owner;
    expect(
      bindScopedAppReads({
        ...owner,
        execution: {
          ...execution,
          consentScope: {
            ...scope,
            purpose: 'daily_report',
            policyVersion: 'daily-report-analysis-v2',
          },
        },
      }),
    ).toEqual([]);
    expect(
      bindScopedAppReads({
        ...owner,
        execution: {
          ...execution,
          consentScope: { ...scope, dataCategories: [] },
        },
      }),
    ).toEqual([]);
    expect(
      bindScopedAppReads({
        ...owner,
        tools: [{ ...owner.tools[0]!, execution: 'external_read_only' }],
      }),
    ).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
  test('revocation during search and cancellation during revision proof discard the result', async () => {
    const { read, request, scope, search, batch, validate } = fixture(id, kind);
    search.mockImplementationOnce(async () => {
      scope.dataCategories.length = 0;
      return batch;
    });
    await expect(read().search(request)).rejects.toThrow('owner retired');
    expect(validate).not.toHaveBeenCalled();
    const next = fixture(id, kind);
    next.validate.mockImplementationOnce(async () => {
      next.controller.abort();
      return true;
    });
    await expect(next.read().search(next.request)).rejects.toThrow(
      'references retired',
    );
  });
  test('a catalog declaration cannot replace a current recipient grant', () => {
    const { owner, request } = fixture(id, kind);
    const { providerId, modelId, recipient } = owner.execution;
    const identity = {
      providerId,
      modelId,
      recipient,
      authorityGeneration: 'first',
      credentialEpoch: 'initial',
    };
    const grant = {
      version: 1 as const,
      catalogVersion: 'synthetic',
      identity,
      permissions: conversationSettingsPermissions,
    };
    const outbound = {
      ...owner.execution,
      signal: request.signal,
      payload: { messages: [{ role: 'user' as const, content: 'synthetic' }] },
    };
    expect(
      settingsGrantCoversRequest(
        grant,
        identity,
        grant.catalogVersion,
        outbound,
      ),
    ).toBe(true);
    expect(
      settingsGrantCoversRequest(
        {
          ...grant,
          permissions: grant.permissions.filter(
            p => p.purpose === 'daily_report',
          ),
        },
        identity,
        grant.catalogVersion,
        outbound,
      ),
    ).toBe(false);
    expect(
      settingsGrantCoversRequest(
        grant,
        { ...identity, authorityGeneration: 'revoked' },
        grant.catalogVersion,
        outbound,
      ),
    ).toBe(false);
  });
});
