import {
  bindStagedFinalEvidenceProjection,
  stagedFinalEvidenceDecoder,
  stagedFinalEvidenceProjection,
} from '../src/multiAgent/stagedFinalEvidenceProjection';
import {
  hasPreparedInitialStagedLocalRead,
  prepareInitialStagedLocalRead,
} from '../src/multiAgent/initialStagedLocalRead';
import { MAX_MULTI_AGENT_BUDGET } from '../src/multiAgent/evidenceContracts';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import type { WorkflowState } from '../src/multiAgent/state';

test.each([
  'remote',
  'no-tools',
  'smaller-window',
  'narrow',
  'retired',
  'empty',
  'positive',
  'zero-tool',
  'zero-model',
  'journal',
] as const)('initial local admission never invents a call or uses external (%s)', async (mode) => {
  const state = {
    modelCalls: 0,
    toolCalls: 0,
    evidenceReferences: [],
  } as unknown as WorkflowState;
  const controller = new AbortController();
  const item = {
    evidenceId: 'e1',
    evidenceRevision: 'er1',
    sourceId: 's1',
    sourceRevision: 'sr1',
    sourceKind: 'personal_record',
    locator: { kind: 'local-evidence', token: 'e1' },
    effectiveTime: null,
    reviewState: 'unknown',
    content: 'synthetic checked evidence',
  };
  const search = jest.fn(async () => ({
    items: [item],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: ['s1'],
        gaps: [],
        truncated: false,
        returnedCount: 1,
        resultLimit: 6,
      },
    ],
    conflicts: [],
  }));
  const foreign = jest.fn();
  const revalidateEvidence = jest.fn(async () => mode !== 'retired');
  const context = {
    options: {
      ...(mode === 'journal' && { journalVerifiedModelDecisions: true }),
      provider: {
        capabilities: {
          toolCalling: mode !== 'no-tools',
          ...(mode === 'smaller-window' && { contextWindowTokens: 4096 }),
        },
      },
      task: {
        prepareStagedInitialLocalRead: true,
        proveStagedRepeatedRead: () => (mode === 'empty' ? undefined : 'witness'),
        retireStagedNativeCallback: true,
        stagedNativeAnalysis: true,
        createStagedFinalEvidenceProjection: () => ({
          projectRequest: (request: unknown) => request,
          canonicalizeResult: (value: unknown, correction?: boolean) =>
            correction ? { correction: value } : value,
        }),
      },
      execution: {
        remoteProcessing: mode === 'remote',
        providerId: 'local-provider',
        modelId: 'local-model',
        recipient: 'protected-local',
        operationRunId: 'synthetic-runtime',
        allowedScope: {
          sourceKinds: ['personal_record'],
          ...(mode === 'narrow' && { sourceIds: ['s1'] }),
        },
        budget: {
          ...MAX_MULTI_AGENT_BUDGET,
          maxEvidenceItems: 6,
          ...(mode === 'zero-tool' && { maxToolCalls: 0 }),
          ...(mode === 'zero-model' && { maxModelCalls: 0 }),
          contextProfile: 'analysis_8k',
          contextWindowTokens: 8192,
          nativeContextAdmission: true,
        },
      },
      tools: [
        {
          id: 'local-health-context',
          sourceKind: 'personal_record',
          execution: 'local_read_only',
          description: 'synthetic local',
          inputSchema: { type: 'object' },
          parseInput: (input: unknown) => input,
          search,
        },
        { id: 'other', execution: 'external_read_only', search: foreign },
      ],
      revalidateEvidence,
    },
    signal: controller.signal,
    timedOut: () => false,
    currentEvidence: { items: [], coverage: [], conflicts: [] },
  } as unknown as RuntimeContext<unknown>;
  const opened = await prepareInitialStagedLocalRead(context, state);
  const admitted = mode === 'positive' || mode === 'remote';
  expect(search).toHaveBeenCalledTimes(
    ['no-tools', 'smaller-window', 'narrow', 'zero-tool', 'zero-model', 'journal'].includes(mode)
      ? 0
      : 1,
  );
  expect(foreign).not.toHaveBeenCalled();
  expect(context.nativeToolMessages).toBeUndefined();
  expect(context.pendingNativeToolCallId).toBeUndefined();
  expect(hasPreparedInitialStagedLocalRead(context)).toBe(admitted);
  if (!admitted) {
    expect(opened).toBe(state);
    expect(context.currentEvidence.coverage).toEqual([]);
    return;
  }
  expect(opened).toMatchObject({
    modelCalls: 0,
    toolCalls: 0,
    evidenceReferences: [expect.objectContaining({ evidenceId: 'e1' })],
  });
  expect(revalidateEvidence).toHaveBeenCalledWith(
    [expect.objectContaining({ evidenceId: 'e1' })],
    controller.signal,
  );
  const evidence = context.currentEvidence;
  const input = {
    request: 'synthetic',
    evidence,
    research: {
      canRequestEvidence: false,
      allowedScope: context.options.execution.allowedScope,
      candidateTools: [],
      remainingModelCalls: 1,
      remainingToolCalls: 0,
      remainingResearchCycles: 0,
    },
  };
  const projection = stagedFinalEvidenceProjection(context, opened, input)!;
  expect(projection).toBeDefined();
  context.currentEvidence = {
    ...evidence,
    items: evidence.items.map((row) => ({
      ...row,
      content: 'same reference, altered content',
    })),
  };
  expect(bindStagedFinalEvidenceProjection(context, input, projection)).toBe(false);
  context.currentEvidence = evidence;
  Object.assign(context.options.execution, {
    recipient: 'retired-recipient',
  });
  expect(bindStagedFinalEvidenceProjection(context, input, projection)).toBe(false);
  Object.assign(context.options.execution, { recipient: 'protected-local' });
  expect(bindStagedFinalEvidenceProjection(context, input, projection)).toBe(true);
  const decode = stagedFinalEvidenceDecoder(context, input)!;
  expect(decode('synthetic')).toBe('synthetic');
  const correction = stagedFinalEvidenceDecoder(context, input, 128)!;
  expect(correction('synthetic')).toEqual({ correction: 'synthetic' });
  const tooSmall = stagedFinalEvidenceDecoder(context, input, 12)!;
  expect(tooSmall('synthetic')).toBeUndefined();
  context.currentEvidence = { ...evidence, coverage: [] };
  expect(decode('synthetic')).toBeUndefined();
  expect(correction('synthetic')).toBeUndefined();
  context.currentEvidence = evidence;
  Object.assign(context.options.execution, {
    recipient: 'retired-recipient',
  });
  expect(decode('synthetic')).toBeUndefined();
  expect(correction('synthetic')).toBeUndefined();
  Object.assign(context.options.execution, { recipient: 'protected-local' });
  await prepareInitialStagedLocalRead(context, opened);
  expect(search).toHaveBeenCalledTimes(1);
});
