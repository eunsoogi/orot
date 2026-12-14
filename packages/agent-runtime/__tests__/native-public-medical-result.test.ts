import { AIMessage } from '@langchain/core/messages';
import { createExternalMedicalAuthorization } from '../src/multiAgent/externalMedicalAuthorization';
import {
  isCanonicalNativePublicMedicalResult,
  publishGraphNativeToolResult,
  transferNativePublicMedicalResult,
  type NativePublicMedicalResultReceiver,
} from '../src/multiAgent/nativePublicMedicalResult';
import type {
  EvidenceBatch,
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '../src/multiAgent/evidenceContracts';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import type { WorkflowState } from '../src/multiAgent/state';

const source = 'europe-pmc';
const run = 'owned-public-run';
const op = 'owned-operation';
const call = 'original-native-call';
const fixedBatch: EvidenceBatch = {
  items: [
    {
      sourceKind: 'external_medical',
      sourceId: source,
      sourceRevision: 'synthetic-retrieval',
      evidenceId: 'MED:synthetic',
      evidenceRevision: 'synthetic-public-revision',
      locator: { provider: 'Europe PMC', recordId: 'synthetic' },
      effectiveTime: null,
      reviewState: 'unknown',
      content: 'Synthetic public abstract only.',
    },
  ],
  coverage: [
    {
      sourceKind: 'external_medical',
      searchedSourceIds: [source],
      gaps: [],
      truncated: false,
      resultLimit: 1,
      returnedCount: 1,
    },
  ],
  conflicts: [],
};

async function fixture(receiver: NativePublicMedicalResultReceiver) {
  const signal = new AbortController().signal;
  let active = true;
  let revisionListener: () => void = () => {};
  const close = jest.fn();
  const transport = jest.fn(async () => ({ status: 'empty' as const }));
  const request: EvidenceSearchRequest = {
    operationRunId: run,
    operationKey: op,
    input: { query: 'synthetic public article' },
    allowedScope: { sourceKinds: ['external_medical'], sourceIds: [source] },
    resultLimit: 1,
    maxPayloadBytes: 4096,
    signal,
  };
  const prepare = createExternalMedicalAuthorization({
    service: { search: transport },
    consent: {
      authorize: async () => 'authorized',
      isAuthorizationCurrent: () => active,
      subscribeAuthorizationInvalidation: (_, listener) => {
        revisionListener = listener;
        return close;
      },
      publishNativePublicResult: receiver,
    },
    parse: () => request.input,
    unavailable: () => false,
    toBatch: () => JSON.parse(JSON.stringify(fixedBatch)) as EvidenceBatch,
  });
  const candidate = await prepare(request);
  if (candidate.status !== 'authorized') throw new Error('Synthetic request was not authorized');
  const original = await candidate.dispatch();
  if ('status' in original) throw new Error('Synthetic request did not complete');
  const batch: EvidenceBatch = JSON.parse(JSON.stringify(original));
  transferNativePublicMedicalResult(original, batch);
  const context = {
    signal,
    pendingNativeToolCallId: call,
    nativeToolMessages: [
      new AIMessage({
        content: '',
        tool_calls: [{ id: call, name: 'europe-pmc-publication-search', args: request.input }],
      }),
    ],
    options: { execution: { operationRunId: run } },
  } as unknown as RuntimeContext<unknown>;
  const state = { pendingOperation: { kind: 'tool', operationKey: op } } as WorkflowState;
  const tool = {
    requiresNativePublicResult: true,
    sourceKind: 'external_medical',
  } as EvidenceSearchTool;
  return {
    batch,
    close,
    transport,
    toolMessageCount: () => (context.nativeToolMessages ?? []).length,
    publish(value = batch, nativeCall = call) {
      return publishGraphNativeToolResult(context, state, tool, value, nativeCall, {});
    },
    revoke() {
      active = false;
      revisionListener();
    },
  };
}

test('only the exact finalized public batch can be spent once, with one lookup', async () => {
  const accept = jest.fn((receipt: Parameters<NativePublicMedicalResultReceiver>[0]) => {
    expect(isCanonicalNativePublicMedicalResult(receipt)).toBe(true);
    expect(isCanonicalNativePublicMedicalResult({ ...receipt })).toBe(false);
    expect(f.toolMessageCount()).toBe(1);
    expect(receipt.nativeCallId).toBe(call);
    expect(receipt.operationRunId).toBe(run);
    expect(receipt.operationKey).toBe(op);
    expect(JSON.parse(receipt.take()!)).toEqual(fixedBatch);
    expect(receipt.take()).toBeUndefined();
    return true;
  });
  const f = await fixture(accept);
  expect(f.close).not.toHaveBeenCalled();
  await expect(f.publish({ ...f.batch })).resolves.toBe(false);
  await expect(f.publish()).resolves.toBe(true);
  await expect(f.publish()).resolves.toBe(false);
  expect(accept).toHaveBeenCalledTimes(1);
  expect(f.toolMessageCount()).toBe(2);
  expect(isCanonicalNativePublicMedicalResult(accept.mock.calls[0]![0])).toBe(false);
  expect(f.transport).toHaveBeenCalledTimes(1);
  expect(f.close).toHaveBeenCalledTimes(1);
});

test('retiring the exact authorization or supplying a foreign call never delivers a batch', async () => {
  const accept = jest.fn(() => true);
  const retired = await fixture(accept);
  retired.revoke();
  await expect(retired.publish()).resolves.toBe(false);
  const foreign = await fixture(accept);
  await expect(foreign.publish(foreign.batch, 'foreign-native-call')).resolves.toBe(false);
  expect(accept).not.toHaveBeenCalled();
  expect(retired.close).toHaveBeenCalledTimes(1);
  expect(foreign.close).toHaveBeenCalledTimes(1);
});

test('revocation during native handoff withholds the exact bytes', async () => {
  const accept: NativePublicMedicalResultReceiver = async (receipt) => {
    await Promise.resolve();
    f.revoke();
    expect(receipt.take()).toBeUndefined();
    expect(f.toolMessageCount()).toBe(1);
    return true;
  };
  const f = await fixture(accept);
  await expect(f.publish()).resolves.toBe(false);
  expect(f.toolMessageCount()).toBe(1);
  expect(f.close).toHaveBeenCalledTimes(1);
});
