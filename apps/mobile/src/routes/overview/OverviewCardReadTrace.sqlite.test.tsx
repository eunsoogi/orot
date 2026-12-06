import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import { observeSharedDatabase } from '../../storage/sharedDatabaseDiagnostics';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

declare const process: { env: Record<string, string | undefined> };
declare const require: (name: 'fs') => {
  appendFileSync(path: string, text: string): void;
};

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

/** ProcessDiagnosticWitness.overviewLine's allow-list. */
const nativeShape =
  /^t=[0-9a-f]{8} path=(startup|live)( (p|q|r|c|e|s|v)=[a-z0-9_.]{1,48})+$/;
const sink = { enabled: true, report: jest.fn() };
let phase: typeof AppState.currentState;
beforeEach(() => {
  sink.report.mockReset();
  NativeModules.OrotProviderDiagnostics = sink;
  phase = AppState.currentState;
  AppState.currentState = 'active';
});
afterEach(() => {
  delete NativeModules.OrotProviderDiagnostics;
  AppState.currentState = phase;
});

/** The card's trace lines, exactly as the device log would show them. */
async function traced(card: string, label: string) {
  await new Promise(resolve => setTimeout(resolve, 0));
  const lines = sink.report.mock.calls
    .filter(
      ([feature, stage]) => feature === 'overview_trace' && stage === card,
    )
    .map(([, , fields]) => {
      expect(fields).toMatch(nativeShape);
      return String(fields);
    });
  expect(new Set(lines.map(line => line.slice(0, 10))).size).toBe(1);
  const evidence = process.env.OROT_TRACE_EVIDENCE;
  if (evidence)
    require('fs').appendFileSync(
      evidence,
      `## ${card} — ${label}\n${lines.map(l => `overview_trace ${card} ${l}`).join('\n')}\n\n`,
    );
  return lines.join('\n');
}

/** SQL fails for statements matching `pattern` while `failing()` holds. */
function failingDatabase(
  base: SqlDatabase,
  pattern: RegExp,
  failing: () => boolean,
) {
  const reject = (sql: string) =>
    failing() && pattern.test(sql)
      ? Promise.reject(
          new Error('[op-sqlite] SQL execution error: disk I/O error'),
        )
      : undefined;
  return observeSharedDatabase({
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
}

/** #3150: for each card, a SQL failure and a rejection after SQL succeeded
 * are told apart from the log alone: card, query, phase and SQLite code. */
test.each(['sql', 'decode'] as const)('Visit questions: %s', async mode => {
  const f = await visitHealthFixture('measurements');
  try {
    await f.save();
    let failing = mode === 'sql';
    const database = failingDatabase(
      f.database,
      /visit_questions/,
      () => failing,
    );
    if (mode === 'decode')
      await f.database.execute(
        "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.legacyField', 1)",
      );
    const state = await loadSavedVisitQuestionState({
      appointmentId: f.prepared.appointment.id,
      registry: new LocalEvidenceReferenceRegistry(),
      sourceReader: createLocalHealthEvidenceRepository(f.database),
      readHealthContext: f.read,
      records: attachReadableRecordList(
        createRecordRepository(database),
        database,
      ),
    });
    failing = false;
    expect(state.status).toBe('error');
    const log = await traced('visit_questions', mode);
    if (mode === 'sql')
      expect(log).toMatch(
        / p=execute q=select\.visit_questions r=failed c=error e=10\b/,
      );
    else expect(log).toMatch(/ p=decode r=reject s=invalid_question\b/);
    // The loader hands the result to the card, which commits it to the screen
    // (OverviewCardScreenTrace).
    expect(log).not.toMatch(/ p=commit /);
  } finally {
    f.close();
  }
});

test.each(['sql', 'decode'] as const)('Health Summary: %s', async mode => {
  const f = await overviewHealthSummaryFixture();
  installProtection(true);
  let failing = false;
  const storage = createConversationArtifactStorage(
    failingDatabase(f.database, /symptom_summary_runs/, () => failing),
  );
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const openStorage = async () => storage;
  const Card = () =>
    useOverviewHealthSummaryArtifact({
      active: true,
      store,
      services: f.services,
      openStorage,
      onOpenSource: jest.fn(),
      onLinkError: jest.fn(),
    }) ?? null;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await store.synchronizeModel();
    const seed = await render(<Card />);
    await fireEvent.press(
      await screen.findByTestId('overview-artifact-health-summary-create'),
    );
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    await seed.unmount();
    sink.report.mockReset();
    if (mode === 'sql') failing = true;
    else
      await f.database.execute(
        "UPDATE symptom_summary_runs SET result_json = '{}'",
      );
    view = await render(<Card />);
    expect(
      await screen.findByTestId('overview-artifact-health-summary-retry'),
    ).toBeVisible();
    const log = await traced('health_summary', mode);
    if (mode === 'sql')
      expect(log).toMatch(/ p=execute q=[a-z_.]+ r=failed c=error e=10\b/);
    else expect(log).toMatch(/ p=decode r=(reject|failed)\b/);
    expect(log).toMatch(/ p=commit r=(error|unavailable)\b/);
  } finally {
    failing = false;
    await view?.unmount();
    store.dispose();
    f.close();
  }
});

test.each(['sql', 'decode'] as const)('Possibility: %s', async mode => {
  const fixture = await healthContextFixture();
  installProtection();
  let failing = false;
  const { newStore, Screen } = await openFixture({
    ...fixture,
    database: failingDatabase(
      fixture.database,
      /possibilityOriginal/,
      () => failing,
    ),
  });
  const { send } = stockSender(fixture);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    const seed = await render(<Screen store={store} send={send} />);
    await fireEvent.press(screen.getByTestId('overview-create-possibility'));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    await seed.unmount();
    sink.report.mockReset();
    if (mode === 'sql') failing = true;
    else
      await fixture.database.execute(
        "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.possibilityOriginal', json('{\"synthetic\":1}')) WHERE json_type(result_json, '$.possibilityOriginal') IS NOT NULL",
      );
    ({ unmount } = await render(<Screen store={store} send={send} />));
    expect(
      await screen.findByTestId('overview-possibility-reload'),
    ).toBeVisible();
    const log = await traced('possibility', mode);
    if (mode === 'sql')
      expect(log).toMatch(
        / p=execute q=possibility\.\w+ r=failed c=error e=10\b/,
      );
    else
      expect(log).toMatch(
        / p=(decode r=(reject|failed)|commit r=unavailable)\b/,
      );
    expect(log).toMatch(/ p=commit r=(error|unavailable)\b/);
  } finally {
    failing = false;
    await unmount?.();
    store.dispose();
    fixture.close();
  }
});
