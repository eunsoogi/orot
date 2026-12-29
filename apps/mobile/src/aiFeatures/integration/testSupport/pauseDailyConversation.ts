import { createDailyReportIdentity } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { entryIntentSender } from '../../../ragConversation/entryIntentSender';
import { setConversationEntryForSession } from '../../../ragConversation/useConversationEntryIntent';
import * as facts from '../dailyReportPreparedFacts';
import type { createDailyReportService } from '../dailyReportService';
import { dailyReportConversationFailure } from '../dailyReportConversationFailure';
import { reportRequest } from './dailyReportFailureStageFixtures';

type Service = ReturnType<typeof createDailyReportService>;
type Sessions = ReturnType<typeof createConversationSessions>;
type Execution = NonNullable<
  NonNullable<Parameters<typeof createConversationSessions>[0]>['execution']
>;

/** Runs a Daily Summary from a retained Conversation and pauses it after its
 * facts are prepared, before any model call. */
export async function pauseDailyConversation(
  database: SqlDatabase,
  service: Service,
  options: {
    readonly execution?: Partial<Execution>;
    /** The Daily Summary button sends a fixed prompt instead of a draft. */
    readonly shortcut?: boolean;
    readonly beforeStart?: (sessions: Sessions) => unknown;
    readonly beforePause?: () => unknown;
  } = {},
) {
  let receive!: (event: ConversationExecutionEvent) => void;
  let started!: () => void;
  const selecting = new Promise<void>(resolve => {
    started = resolve;
  });
  let ready!: () => void;
  const gate = new Promise<void>(resolve => {
    ready = resolve;
  });
  const realPrepare = facts.prepareDailyReportFacts;
  const prepared = jest
    .spyOn(facts, 'prepareDailyReportFacts')
    .mockImplementationOnce(async (...args) => {
      const exact = await realPrepare(...args);
      expect(exact.providerFacts.length).toBeGreaterThan(0);
      started();
      await gate;
      return exact;
    });
  const begin = jest.fn(async (_requestId: string) => true);
  const storage = createConversationArtifactStorage(database);
  let sequence = 0;
  const sessions = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `synthetic-${++sequence}`,
      now: () => '2035-01-01T12:00:00.000Z',
    }),
    execution: {
      begin,
      end: () => {},
      isActive: async () => true,
      protectedDataAvailable: async () => true,
      subscribe: listener => {
        receive = listener;
        return () => {};
      },
      ...options.execution,
    },
  });
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  let output: Awaited<ReturnType<Service>> | undefined;
  const ask = () => {
    output = undefined;
    setConversationEntryForSession(sessions, 1, {
      intent: 'daily-report',
      entryKey: 'synthetic-daily',
      reportRequest: identity,
    });
    const send = entryIntentSender(
      sessions,
      1,
      async (_q, _h, signal, observer, entry) => {
        expect(entry?.reportRequest).toEqual(identity);
        output = await service({ ...reportRequest(signal), observer });
        return output.status === 'failed'
          ? dailyReportConversationFailure(output.code)
          : { status: 'answer', answer: 'synthetic result', citations: [] };
      },
    );
    if (options.shortcut)
      return sessions.sendPrompt(1, '합성 일일보고서', send);
    sessions.setDraft(1, '합성 일일보고서');
    return sessions.send(1, send);
  };
  await options.beforeStart?.(sessions);
  const pending = Promise.resolve(ask());
  try {
    await Promise.race([
      selecting,
      pending.then(() => {
        throw Error('No prepared data boundary');
      }),
    ]);
    await options.beforePause?.();
    receive({ kind: 'pause-requested', requestId: begin.mock.lastCall![0] });
    ready();
    const resume = () => sessions.getSnapshot().sessions[0]?.continueWorkflow;
    for (let step = 0; step < 100 && !resume(); step += 1)
      await new Promise(resolve => setTimeout(resolve, 5));
    return {
      sessions,
      begin,
      pending,
      resume,
      ask,
      emit: (event: ConversationExecutionEvent) => receive(event),
      output: () => output,
    };
  } finally {
    ready();
    prepared.mockRestore();
  }
}

export const warmCheckpoints = async (database: SqlDatabase) =>
  (await database.execute('SELECT * FROM daily_report_warm_checkpoints')).rows;
