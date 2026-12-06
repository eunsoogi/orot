import { render, screen } from '@testing-library/react-native';
import { AppState, NativeModules, Text } from 'react-native';
import {
  createAppointmentRepository,
  createRecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import {
  OverviewOwnedArtifacts,
  OverviewVisitArtifactBoundary,
} from './OverviewOwnedArtifacts';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { aliasProtectedReadEpoch } from '../../storage/protectedReadEpoch';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import { observeSharedDatabase } from '../../storage/sharedDatabaseDiagnostics';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { withScene } from './testSupport/savedReportDisplayScene';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

const nativeShape =
  /^t=[0-9a-f]{8} path=(startup|live)( (p|q|r|c|e|s|v)=[a-z0-9_.]{1,48})+$/;
const sink = { enabled: true, report: jest.fn() };
beforeEach(() => {
  sink.report.mockReset();
  NativeModules.OrotProviderDiagnostics = sink;
});
afterEach(() => {
  delete NativeModules.OrotProviderDiagnostics;
});

async function traced(card: string) {
  await new Promise(resolve => setTimeout(resolve, 0));
  const lines = sink.report.mock.calls
    .filter(
      ([feature, stage]) => feature === 'overview_trace' && stage === card,
    )
    .map(([, , fields]) => {
      expect(fields).toMatch(nativeShape);
      return String(fields);
    });
  // One read, one id, ended with the schema version (#3150 QA B3).
  expect(new Set(lines.map(line => line.slice(0, 10))).size).toBe(1);
  expect(lines.join('\n')).toMatch(/ p=schema v=\d+$/m);
  return lines.join('\n');
}

/** The shared database as the app opens it with diagnostics on: a failed
 * statement is tagged, and the schema version is primed once. */
function sharedDatabase(base: SqlDatabase, pattern: RegExp, on: () => boolean) {
  const reject = (sql: string) =>
    on() && pattern.test(sql)
      ? Promise.reject(
          new Error('[op-sqlite] SQL execution error: disk I/O error'),
        )
      : undefined;
  const failing = {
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
  } as SqlDatabase;
  const owner = observeSharedDatabase(failing);
  aliasProtectedReadEpoch(base, failing);
  aliasProtectedReadEpoch(base, owner);
  return owner;
}

/** #3150 (QA B2): the Visit card logs its screen commit under the read's
 * trace, so the log shows what the card actually displayed. */
test.each(['sql', 'decode', 'shown'] as const)(
  'Visit questions commit to the screen: %s',
  async mode => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture();
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await f.save();
      if (mode === 'decode')
        await f.database.execute(
          "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.legacyField', 1)",
        );
      const database = sharedDatabase(
        f.database,
        /visit_questions/,
        () => mode === 'sql',
      );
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
      view = await render(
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
      if (mode === 'shown')
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
      else
        expect(
          await screen.findByTestId('overview-saved-visit-questions'),
        ).toBeVisible();
      jest.useRealTimers();
      const log = await traced('visit_questions');
      if (mode === 'sql') {
        expect(log).toMatch(
          / p=execute q=select\.visit_questions r=failed c=error e=10\b/,
        );
        expect(log).toMatch(/ p=commit r=error$/m);
      } else if (mode === 'decode') {
        expect(log).toMatch(/ p=decode r=reject s=invalid_question\b/);
        expect(log).toMatch(/ p=commit r=unavailable$/m);
      } else expect(log).toMatch(/ p=commit r=shown$/m);
    } finally {
      await view?.unmount();
      f.close();
      AppState.currentState = previous;
      jest.useRealTimers();
    }
  },
);

/** #3150 (QA B1): the cold first entry reads Summary and Possibility on the
 * startup path; each read logs its own trace there too. */
test.each([
  ['summary', 'health_summary', /symptom_summary_runs/],
  ['possibility', 'possibility', /possibilityOriginal/],
] as const)('startup %s read failure is traced', (mode, card, pattern) =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(mode, controller.signal);
    let failing = true;
    try {
      const database = sharedDatabase(seeded.database, pattern, () => failing);
      sink.report.mockReset();
      const preview = await mountStartupPreview(database);
      await preview.unmount();
      failing = false;
      const log = await traced(card);
      expect(log).toMatch(/^t=[0-9a-f]{8} path=startup /);
      expect(log).toMatch(/ p=execute q=[a-z_.]+ r=failed c=error e=10\b/);
      expect(log).toMatch(/ p=commit r=error$/m);
    } finally {
      failing = false;
      controller.abort();
      seeded.close();
    }
  }),
);
