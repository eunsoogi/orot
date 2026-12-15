import { installProviderDiagnosticsBridge } from '../../../../test-support/providerDiagnosticsBridge';
import type { actualSendRetentionFixture } from './actualSendRetentionFixture';

interface SendProfile {
  f: Awaited<ReturnType<typeof actualSendRetentionFixture>>['f'];
  started: number;
  marks: Record<string, number>;
  currentPhase(): string;
  setPhase(value: string): void;
}

// The test owns phase transitions for tool execution and replay. The observers
// report the same current phase to the suite's transaction instrumentation.
export function installSendProfile({
  f,
  started,
  marks,
  currentPhase,
  setPhase,
}: SendProfile) {
  const phaseDiagnostics: Record<string, Record<string, number>> = {};
  const report = jest.fn((_provider, stage, outcome) => {
    if (stage.startsWith('conversation_'))
      marks[`${stage}:${outcome}`] = performance.now() - started;
    if (
      stage === 'conversation_final_history_validation' &&
      outcome === 'started'
    )
      setPhase('final-history');
    if (stage === 'conversation_retention_capture' && outcome === 'started')
      setPhase('retention');
    if (outcome === 'completed' && stage.startsWith('report_sql_')) {
      const group = (phaseDiagnostics[currentPhase()] ??= {});
      group[stage] = (group[stage] ?? 0) + 1;
    }
  });
  const restoreDiagnostics = installProviderDiagnosticsBridge(report);
  const save = jest.fn(
    async (
      candidate: import('../../../ragConversation/conversationRetention').ConversationRetentionCandidate,
    ) => {
      marks.save = performance.now() - started;
      setPhase('save');
      await f.storage.append({
        ...candidate,
        id: 'saved-answer',
        sessionId: 'session',
        createdAt: '2026-11-02T00:00:00.000Z',
        status: 'complete',
      });
    },
  );
  return { report, phaseDiagnostics, restoreDiagnostics, save };
}
