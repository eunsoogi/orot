import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createAppointmentReminderRuntime } from '../../../appointmentReminders/AppointmentReminderContext';
import { visitTurnPreparation } from './visitTurnPreparationFixture';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { ensureConversationArtifactSchema } from '../../../storage/conversationArtifactSchemaAdmission';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { useOverviewSavedVisitPreview } from '../useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from '../useOverviewVisitQuestionsArtifact';

import { overviewFeatureServicesFixture } from './overviewFeatureServicesFixture';
import { stockSender } from './overviewPossibilityFixture';
import { createArchiveFixturePath } from './freshGuardedArchiveFixture';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { OverviewPossibilityArtifact } from '../OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from '../useOverviewPossibilityArtifact';
import { openLocalConversationArchiveDatabase } from '../../../storage/secureConversationArchiveDatabase';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';

export async function openVisitWidgetJoinFixture() {
  const { path, cleanup } = createArchiveFixturePath();
  const f = await visitHealthFixture('sleep', path);
  const seed = await overviewFeatureServicesFixture(path);
  const sql: string[] = [];
  const trace = (q: string) => {
    if (/^(INSERT|UPDATE|DELETE|CREATE)/i.test(q.trim()))
      sql.push(q.trim().split(/\s+/).slice(0, 7).join(' '));
  };
  const raw = seed.database;
  let queue = Promise.resolve();
  const receipts: string[] = [];
  const queueTransaction: typeof raw.transaction = work => {
    const p = queue.then(() =>
      raw.transaction(tx =>
        work({
          ...tx,
          execute: (q, a) => {
            trace(q);
            return tx.execute(q, a);
          },
        }),
      ),
    );
    queue = p.catch(() => {});
    return p;
  };
  const db = agentMemoryDatabaseFacade(
    guardedNativeDatabase(
      {
        ...raw,
        execute: (q, a) => {
          trace(q);
          return raw.execute(q, a);
        },
        transaction: queueTransaction,
      },
      undefined,
      async (work, observe) => {
        try {
          await queueTransaction(work);
          receipts.push('committed');
          observe('committed');
        } catch (error) {
          receipts.push('unconfirmed');
          observe('unconfirmed');
          throw error;
        }
      },
    ),
  );
  await ensureConversationArtifactSchema(db);
  const current = (x: typeof db) => x === db;
  const currentScreen = () => true;
  function Possibility() {
    return (
      <OverviewPossibilityArtifact
        artifact={useOverviewPossibilityArtifact({
          store,
          send,
          active: true,
          openDatabase: openLocalConversationArchiveDatabase,
          isCurrent: currentScreen,
          isCurrentDatabase: current,
        })}
        onOpenCitation={jest.fn()}
      />
    );
  }

  const { send } = stockSender(seed);
  const archive = createConversationArtifactStorage(db, v => v === db);
  const store = createConversationSessions({
    ...seed.services.conversationSessionOptions!(),
    retention: createConversationSessionRetention({
      openStorage: async () => archive,
      createId: (() => {
        let id = 0;
        return () => `joined-${++id}`;
      })(),
      now: () => now,
    }),
  });
  let release!: () => void;
  const held = new Promise<void>(r => {
    release = r;
  });
  const row = f.prepared.appointment;
  const { loadSaved, prepare, services } = visitTurnPreparation(f, db);
  const runtime = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, db),
  );
  function Visit() {
    const saved = useOverviewSavedVisitPreview({
      appointment: row,
      active: true,
      loadSaved,
    });
    return (
      useOverviewVisitQuestionsArtifact(
        {
          appointment: row,
          active: true,
          store,
          prepare,
          services,
          theme,
          onOpenSource: jest.fn(),
        },
        saved,
      ) ?? null
    );
  }

  return {
    f,
    seed,
    db,
    store,
    sql,
    receipts,
    send,
    row,
    runtime,
    Possibility,
    Visit,
    held,
    release,
    cleanup,
  };
}
