import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationVisitTurn } from '../../../aiFeatures/integration/conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import { createAppointmentReminderRuntime } from '../../../appointmentReminders/AppointmentReminderContext';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { ensureConversationArtifactSchema } from '../../../storage/conversationArtifactSchemaAdmission';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { useOverviewSavedVisitPreview } from '../useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from '../useOverviewVisitQuestionsArtifact';

import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { stockSender } from './overviewPossibilityFixture';
import { useOverviewHealthSummaryArtifact } from '../useOverviewHealthSummaryArtifact';
import { createArchiveFixturePath } from './freshGuardedArchiveFixture';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { OverviewPossibilityArtifact } from '../OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from '../useOverviewPossibilityArtifact';
import { openLocalConversationArchiveDatabase } from '../../../storage/secureConversationArchiveDatabase';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';

export async function openVisitWidgetJoinFixture() {
  const { path, cleanup } = createArchiveFixturePath();
  const f = await visitHealthFixture('sleep', path);
  const seed = await overviewHealthSummaryFixture(path);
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
  function Summary() {
    return (
      useOverviewHealthSummaryArtifact({
        active: true,
        store,
        services: seed.services,
        onOpenSource: jest.fn(),
        onLinkError: jest.fn(),
      }) ?? null
    );
  }
  let release!: () => void;
  const held = new Promise<void>(r => {
    release = r;
  });
  const row = f.prepared.appointment;
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = createLocalHealthEvidenceRepository(db);
  const option = createAppleSelectionOption('available');
  const data = { ...localData([]).data, repository };
  const loadSaved = (appointmentId: string) =>
    loadSavedVisitQuestionState({
      appointmentId,
      records: f.records,
      sourceReader: repository,
      readHealthContext: f.read,
      registry,
    });
  const register = jest.fn();
  const run = createConversationVisitTurn({
    loadLocalData: async () => data,
    registry,
    loadSaved,
    registerSource: register,
  });
  const prepare: NonNullable<
    ConversationScreenProps['prepareVisitQuestions']
  > = (question, _history, signal, observer, context) =>
    run({
      question,
      signal: signal!,
      observer,
      context,
      resolveSelectedAi: async () => ({
        status: 'ready',
        provider: option.provider,
        option,
        modelId: option.modelId,
        selection: {
          providerId: option.provider.id,
          modelId: option.modelId,
        },
        recipient: 'synthetic on-device',
        remoteProcessing: false,
      }),
      confirmConsent: async () => false,
    });
  const services = {
    resolveSource: registry.resolve.bind(registry),
    registerVisitQuestionSource: register,
  };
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
    Summary,
    Visit,
    held,
    release,
    cleanup,
  };
}
