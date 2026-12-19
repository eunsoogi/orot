import { conversationWorkflowContinuationFixture } from '../testSupport/conversationWorkflowContinuationFixture';
import { createConversationOperationJournal } from '../conversationOperationJournal';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { reportNativeContext } from '../../providers/reportNativeContext';
import {
  bindNativeReportContext,
  nativeReportRequest,
} from '../../../../../packages/agent-runtime/src/multiAgent/nativeReportContext';
import { canonicalJson } from '../../../../../packages/agent-runtime/src/multiAgent/protocol';
import {
  coldNativeReportAdmission,
  coldRagFactoryVersion,
} from '../../aiFeatures/integration/coldNativeReportOutput';

const owner = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
  operationRunId: 'run',
};
test.each([
  'native cold loses receipt',
  'legacy cold remains exact',
  'freshly reattested native cold',
] as const)('exact protected SQLite prepared operation: %s', async mode => {
  const f = await conversationWorkflowContinuationFixture();
  try {
    const pick = createAppleSelectionOption('available', 8192, true);
    const scope = reportNativeContext(pick)!;
    const live = {
      ...f.options.execution,
      providerId: pick.provider.id,
      modelId: pick.modelId,
      recipient: 'on-device',
      remoteProcessing: false,
    };
    const request = {
      messages: [
        {
          role: 'user' as const,
          content: 'Synthetic report source witness, no medical data',
        },
      ],
      maxOutputTokens: 1024,
    };
    const shape = (execution: typeof live) =>
      canonicalJson({
        request: nativeReportRequest(pick.provider, execution, request),
        execution,
      });
    if (mode !== 'legacy cold remains exact')
      bindNativeReportContext(live, scope);
    const op = {
      operationId: 'model-1:call-1',
      input: shape(live),
      evidenceReferences: [],
    };
    // All three cases really persist the ready (never dispatched) operation.
    const before = await createConversationOperationJournal(
      f.connection.database,
      owner,
      async () => true,
    );
    expect(await before.loadOrCreate(op)).toEqual({
      status: 'ready',
      revision: 0,
    });
    const cold = JSON.parse(JSON.stringify(live)) as typeof live;
    const after = await createConversationOperationJournal(
      f.connection.database,
      owner,
      async () => true,
    );
    expect(await after.loadPrepared!(op.operationId)).toEqual(op);
    const denied = await createConversationOperationJournal(
      f.connection.database,
      owner,
      async () => false,
    );
    expect(await denied.loadPrepared!(op.operationId)).toBeUndefined();
    const selected = {
      status: 'ready' as const,
      provider: pick.provider,
      option: pick,
      modelId: pick.modelId,
      selection: { providerId: pick.provider.id, modelId: pick.modelId },
      recipient: 'on-device',
      remoteProcessing: false,
    };
    const closure = coldNativeReportAdmission(
      mode !== 'legacy cold remains exact',
      selected,
      { execution: cold, provider: pick.provider },
    );
    expect(
      nativeReportRequest(pick.provider, cold, request).maxOutputTokens,
    ).toBe(1024);
    if (mode === 'freshly reattested native cold') {
      expect(closure?.current(selected)).toBe(true);
      const replacement = { ...pick.provider };
      expect(
        closure?.current({
          ...selected,
          provider: replacement,
          option: { ...pick, provider: replacement },
        }),
      ).toBe(false);
      closure?.bind();
    }
    expect(
      coldRagFactoryVersion({
        ...f.options,
        execution: live,
        provider: pick.provider,
        context: { intent: 'possibilities', explicitPossibilityChoice: true },
      }),
    ).toBe(
      mode === 'legacy cold remains exact'
        ? 'rag-cold-v1'
        : 'rag-cold-native-report-output-v2',
    );
    expect(
      coldRagFactoryVersion({
        ...f.options,
        execution: live,
        provider: pick.provider,
        context: { intent: 'possibilities' },
      }),
    ).toBe('rag-cold-v1');
    expect(() =>
      coldNativeReportAdmission(
        true,
        { ...selected, recipient: 'foreign' },
        { execution: cold, provider: pick.provider },
      ),
    ).toThrow('selection changed');
    expect(() =>
      coldNativeReportAdmission(
        true,
        { ...selected, provider: { ...pick.provider } },
        { execution: cold, provider: pick.provider },
      ),
    ).toThrow('selection changed');
    const freshInput = shape(cold);
    const actual = await after.loadOrCreate({ ...op, input: freshInput });
    if (mode === 'native cold loses receipt') {
      expect(JSON.parse(op.input).request.maxOutputTokens).toBeUndefined();
      expect(JSON.parse(freshInput).request.maxOutputTokens).toBe(1024);
      expect(actual).toEqual({ status: 'invalidated' });
      expect(await after.loadPrepared!(op.operationId)).toBeUndefined();
      expect(
        (
          await f.connection.database.execute(
            'SELECT status,input,result,claim FROM conversation_operation_journal',
          )
        ).rows,
      ).toEqual([
        { status: 'invalidated', input: null, result: null, claim: null },
      ]);
      return;
    }
    expect(freshInput).toBe(op.input);
    expect(actual).toEqual({ status: 'ready', revision: 0 });
    const claim = await after.begin({ ...op, input: freshInput, revision: 0 });
    expect(claim.status).toBe('claimed');
    expect(await before.begin({ ...op, revision: 0 })).toEqual({
      status: 'blocked',
    });
  } finally {
    f.connection.close();
  }
});
