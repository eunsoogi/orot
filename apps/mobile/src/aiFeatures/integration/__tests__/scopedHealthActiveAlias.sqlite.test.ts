import { AppState, NativeEventEmitter, Platform } from 'react-native';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { createVisitHealthContext } from '../../../agent/visitQuestions/healthContext';
import { visitQuestionCitationKey } from '../../../agent/visitQuestions/evidence';
import type { VisitQuestionEvidenceMetadata } from '../../../agent/visitQuestions/evidence';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  beginScopedHealthRun,
  disposeScopedHealthRun,
} from '../scopedHealthRunRegistry';
import { scopedHealthContextReader } from '../../../healthEvidence/healthContext/scopedHealthContextReader';
import { scopedHealthReportReceipt } from '../../../healthEvidence/healthContext/scopedHealthReportReceipt';
import { scopedHealthProofForAlias } from '../scopedHealthAliasBinding';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import {
  fixture,
  request,
  inside,
  outside,
  changed,
} from '../testSupport/scopedHealthActiveAliasFixture';

jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
  NativeEventEmitter: jest.fn(),
  NativeModules: {},
  Platform: { OS: 'ios' },
}));
const setExecution = mockNativeModulePerTest('ConversationExecutionModule');
const remove = jest.fn();
const addListener = jest.fn(
  (_name: string, _listener: (event: unknown) => void) => ({ remove }),
);
beforeEach(() => {
  jest.clearAllMocks();
  setExecution({
    protectedDataAvailable: async () => true,
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  });
  Object.assign(Platform, { OS: 'ios' });
  Object.assign(AppState, { currentState: 'active' });
  Object.assign(NativeEventEmitter.prototype, { addListener });
});
test('active Disease tool alias positively admits outside physical delete, rejects used edit and restore, and never changes historical source opening', async () => {
  const f = await fixture(),
    controller = new AbortController();
  const registry = new LocalEvidenceReferenceRegistry();
  const run = beginScopedHealthRun(registry, controller.signal);
  try {
    const storage = createConversationArtifactStorage(f.sqlite.database);
    const event: ConversationToolEvent = {
      version: 1,
      operationRunId: 'synthetic-call-run',
      callId: 'synthetic-call',
      toolName: 'local-health-context',
      order: 1,
      status: 'completed',
      inputSummary: { sourceKind: 'personal_record' },
      sources: [],
    };
    const owner = {
      sessionId: 'synthetic-call-session',
      messageId: 'synthetic-call-message',
      sessionVersion: 0,
    };
    await storage.createSession(
      owner.sessionId,
      await storage.currentGeneration(),
    );
    const append = { ...owner, createdAt: '2026-10-01T04:00:00.000Z', event };
    await storage.appendToolEvent(append);
    const readEvent = () =>
      storage.readToolCall(
        owner.sessionId,
        event.operationRunId,
        event.callId,
        owner.messageId,
      );
    expect((await readEvent())?.toolEvents).toEqual([event]);
    const tool = createHealthContextTool(f.read, registry, 'disease');
    const batch = await tool.search(request(controller.signal));
    if ('status' in batch) throw Error('Expected stock period item.');
    expect(batch.items).toHaveLength(1);
    const item = batch.items[0]!;
    expect(item.content).toContain('72');
    const binding = scopedHealthProofForAlias(registry, item);
    expect(binding?.proof?.run).toBe(run);
    expect(await registry.revalidateEvidence([item], controller.signal)).toBe(
      true,
    );
    await f.repository.delete('health_observation', outside.id);
    expect(await registry.revalidateEvidence([item], controller.signal)).toBe(
      true,
    );
    expect(await registry.readSource(item, controller.signal)).toMatchObject({
      status: 'available',
    });
    await storage.discardToolEvent({
      ...owner,
      operationRunId: event.operationRunId,
      callId: event.callId,
    });
    expect(
      (
        await f.sqlite.database.execute(
          'SELECT session_id,run_id,call_id FROM conversation_tool_removed_calls WHERE session_id=? AND run_id=? AND call_id=?',
          [owner.sessionId, event.operationRunId, event.callId],
        )
      ).rows,
    ).toEqual([
      {
        session_id: owner.sessionId,
        run_id: event.operationRunId,
        call_id: event.callId,
      },
    ]);
    expect(await readEvent()).toBeUndefined();
    await expect(storage.appendToolEvent(append)).rejects.toThrow(
      'unavailable',
    );
    expect(await readEvent()).toBeUndefined();
    expect(await registry.revalidateEvidence([item], controller.signal)).toBe(
      true,
    );
    await f.repository.put('health_observation', changed);
    await f.repository.put('health_observation', inside);
    expect(await registry.revalidateEvidence([item], controller.signal)).toBe(
      false,
    );
    expect(await registry.readSource(item, controller.signal)).toMatchObject({
      status: 'changed',
    });
    expect(
      await registry.readSource(item, controller.signal, 'saved-source'),
    ).toMatchObject({ status: 'available' });
  } finally {
    await disposeScopedHealthRun(registry, controller.signal);
    f.sqlite.close();
  }
});
test.each(['aba', 'retired'] as const)(
  'Visit actual original selected period rejects %s, never historical fallback for active evidence',
  async mode => {
    const f = await fixture(),
      controller = new AbortController();
    const metadata = new Map<string, VisitQuestionEvidenceMetadata>();
    const context = createVisitHealthContext(
      f.read,
      metadata,
      undefined,
      controller.signal,
    );
    try {
      const batch = await context.tool.search(request(controller.signal));
      if ('status' in batch) throw Error('Expected stock Visit evidence.');
      expect(batch.items).toHaveLength(1);
      const item = batch.items[0]!;
      const source = metadata.get(
        visitQuestionCitationKey(item),
      )?.healthContextSource;
      if (!source) throw Error('Expected actual captured source.');
      expect(await context.validate(source)).toBe(true);
      if (mode === 'retired') {
        await context.visitTools.disposeHealthContextProof();
        expect(await context.validate(source)).toBe(false);
        expect(await context.reload(item)).toBeUndefined();
        expect(await context.reloadCited(item)).toMatchObject({
          item: { evidenceRevision: item.evidenceRevision },
        });
        return;
      }
      await f.repository.delete('health_observation', outside.id);
      expect(await context.validate(source)).toBe(true);
      expect(await context.reload(item)).toMatchObject({
        evidenceRevision: item.evidenceRevision,
      });
      await f.repository.put('health_observation', changed);
      await f.repository.put('health_observation', inside);
      expect(await context.validate(source)).toBe(false);
      expect(await context.reload(item)).toBeUndefined();
    } finally {
      await context.visitTools.disposeHealthContextProof();
      f.sqlite.close();
    }
  },
);
test('native positive unlock cannot re-admit same original run after observed protection loss', async () => {
  const f = await fixture(),
    controller = new AbortController();
  const registry = new LocalEvidenceReferenceRegistry();
  const run = beginScopedHealthRun(registry, controller.signal);
  try {
    const batch = await createHealthContextTool(
      f.read,
      registry,
      'disease',
    ).search(request(controller.signal));
    if ('status' in batch) throw Error('Expected stock period item.');
    const item = batch.items[0]!;
    expect(scopedHealthProofForAlias(registry, item)?.proof?.run).toBe(run);
    expect(await registry.revalidateEvidence([item], controller.signal)).toBe(
      true,
    );
    expect(addListener).toHaveBeenCalledTimes(1);
    const native = addListener.mock.calls[0]![1];
    native({ kind: 'protectedData', available: false });
    native({ kind: 'protectedData', available: true });
    expect(await registry.revalidateEvidence([item], controller.signal)).toBe(
      false,
    );
    expect(await run.nativeProtection()!.available()).toBe(false);
  } finally {
    await disposeScopedHealthRun(registry, controller.signal);
    expect(remove).toHaveBeenCalledTimes(1);
    f.sqlite.close();
  }
});

test.each([false, true])(
  'standalone scoped read releases its own native protection listener (loss=%s)',
  async lost => {
    const f = await fixture();
    try {
      if (lost)
        addListener.mockImplementationOnce((_name, listener) => {
          listener({ kind: 'protectedData', available: false });
          return { remove };
        });
      const read = scopedHealthContextReader(f.read)!;
      const report = await read(
        {
          fromInclusive: '2026-10-01T00:00:00Z',
          toExclusive: '2026-10-02T00:00:00Z',
          timeZone: 'UTC',
        },
        ['measurements'],
        new AbortController().signal,
      );
      if (lost) expect(scopedHealthReportReceipt(report)).toBeUndefined();
      else expect(scopedHealthReportReceipt(report)).toBeDefined();
      expect(addListener).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      f.sqlite.close();
    }
  },
);
