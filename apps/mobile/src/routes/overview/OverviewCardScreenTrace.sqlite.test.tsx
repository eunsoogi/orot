import { render, screen } from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import {
  overviewTraceDatabase,
  renderOverviewVisitCard,
} from './testSupport/overviewTraceScene';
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
  // Each read's own owner's version, also after a failed statement.
  expect(lines.at(-1)).toMatch(/ p=schema v=22$/);
  return lines.join('\n');
}

/** #3150 (QA B2): the Visit card logs its screen commit under the read's
 * trace, so the log shows what the card actually displayed. */
test.each(['sql', 'decode', 'unsupported', 'shown'] as const)(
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
          "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.priority', 'synthetic-invalid-priority')",
        );
      if (mode === 'unsupported')
        await f.database.execute(
          "UPDATE visit_questions SET payload_json = json_set(payload_json, '$.syntheticFutureField', ?)",
          ['synthetic-value-not-for-diagnostics'],
        );
      const { database } = overviewTraceDatabase(
        f.database,
        /visit_questions/,
        () => mode === 'sql',
      );
      view = await renderOverviewVisitCard(f, database);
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
      } else if (mode === 'unsupported') {
        expect(screen.queryByText(f.question.questionText)).toBeNull();
        expect(log).toMatch(/ p=decode r=reject s=unsupported_structure\b/);
        expect(log).toMatch(/ p=commit r=unavailable$/m);
        expect(log).not.toContain('syntheticFutureField');
        expect(log).not.toContain('synthetic-value-not-for-diagnostics');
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
      const { database } = overviewTraceDatabase(
        seeded.database,
        pattern,
        () => failing,
      );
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
