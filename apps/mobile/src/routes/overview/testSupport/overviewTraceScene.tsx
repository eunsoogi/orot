import { render } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  CURRENT_SCHEMA_VERSION,
  createAppointmentRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../../appointmentReminders/AppointmentReminderContext';
import {
  OverviewOwnedArtifacts,
  OverviewVisitArtifactBoundary,
} from '../OverviewOwnedArtifacts';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import { consent } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { noteOverviewSchemaVersion } from '../../../storage/overviewReadTrace';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { aliasProtectedReadEpoch } from '../../../storage/protectedReadEpoch';
import { attachReadableRecordList } from '../../../storage/readableRecordList';
import { observeSharedDatabase } from '../../../storage/sharedDatabaseDiagnostics';

/** The shared database as the app opens it (diagnostics follow the sink
 * flag): a failed statement is tagged, and the startup records the version
 * it migrated. Every statement the card runs is recorded in order. */
export function overviewTraceDatabase(
  base: SqlDatabase,
  pattern: RegExp,
  on: () => boolean,
) {
  const statements: string[] = [];
  const reject = (sql: string) =>
    on() && pattern.test(sql)
      ? Promise.reject(
          new Error('[op-sqlite] SQL execution error: disk I/O error'),
        )
      : undefined;
  const run = (sql: string, work: () => ReturnType<SqlDatabase['execute']>) => {
    statements.push(sql);
    return reject(sql) ?? work();
  };
  const failing = {
    ...base,
    execute: (sql: string, args?: never) =>
      run(sql, () => base.execute(sql, args)),
    transaction: operation =>
      base.transaction(tx =>
        operation({
          ...tx,
          execute: (sql: string, args?: never) =>
            run(sql, () => tx.execute(sql, args)),
        }),
      ),
  } as SqlDatabase;
  const owner = observeSharedDatabase(failing);
  aliasProtectedReadEpoch(base, failing);
  aliasProtectedReadEpoch(base, owner);
  noteOverviewSchemaVersion(owner, CURRENT_SCHEMA_VERSION);
  return { database: owner, statements };
}

type VisitFixture = Awaited<ReturnType<typeof visitHealthFixture>>;

/** The stock At a Glance Visit card over this database. */
export function renderOverviewVisitCard(
  f: VisitFixture,
  database: SqlDatabase,
) {
  const records = attachReadableRecordList(
    createRecordRepository(database),
    database,
  );
  const runtime = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  const loadSaved = (appointmentId: string) =>
    loadSavedVisitQuestionState({
      appointmentId,
      records,
      sourceReader: createLocalHealthEvidenceRepository(f.database),
      readHealthContext: f.read,
      registry: new LocalEvidenceReferenceRegistry(),
    });
  const ownership = { isCurrent: () => true, subscribe: () => () => {} };
  return render(
    <AppointmentReminderProvider runtime={runtime}>
      <OverviewOwnedArtifacts
        isCurrent={() => true}
        retainedPresentation={() => true}
        ownership={ownership}
        services={createAiFeatureServices(consent, {})}
        onOpenSource={jest.fn()}
        prepare={undefined}
      >
        <Text>Overview</Text>
        <OverviewVisitArtifactBoundary
          appointment={{ ...f.prepared.appointment }}
          appointmentState="ready"
          loadSaved={loadSaved}
          render={visit => <>{visit}</>}
        />
      </OverviewOwnedArtifacts>
    </AppointmentReminderProvider>,
  );
}

/** The app's migrated shared database (and the facade card reads use), where
 * SQL fails for statements matching `pattern` while `failing()` holds. */
export function failingDatabase(
  base: SqlDatabase,
  pattern: RegExp,
  failing: () => boolean,
  message = 'disk I/O error',
) {
  const reject = (sql: string) =>
    failing() && pattern.test(sql)
      ? Promise.reject(new Error(`[op-sqlite] SQL execution error: ${message}`))
      : undefined;
  const owner = observeSharedDatabase({
    ...base,
    execute: (sql: string, args?: never) =>
      reject(sql) ?? base.execute(sql, args),
    transaction: operation =>
      base.transaction(tx =>
        operation({
          ...tx,
          execute: (sql: string, args?: never) =>
            reject(sql) ?? tx.execute(sql, args),
        }),
      ),
  } as SqlDatabase);
  noteOverviewSchemaVersion(owner, CURRENT_SCHEMA_VERSION, () => [
    agentMemoryDatabaseFacade(owner),
  ]);
  return owner;
}
