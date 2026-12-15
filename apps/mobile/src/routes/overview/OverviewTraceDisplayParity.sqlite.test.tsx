import '../../../test-support/mocks/conversationExecution';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  overviewTraceDatabase,
  renderOverviewVisitCard,
} from './testSupport/overviewTraceScene';

const setDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');

const sink = { enabled: true, report: jest.fn() };
beforeEach(() => {
  setDiagnostics(sink);
});

/** #3150 (QA): diagnostics never change what a card reads or when it shows.
 * With them on, the Visit card runs exactly the statements it runs with them
 * off, in the same order, from the moment the shared database is opened (no
 * version query queues ahead of its read), and shows the same questions. Its
 * own process: nothing earlier has opened a shared database. */
test('the Visit card reads and shows the same with diagnostics on and off', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const runs: string[][] = [];
  try {
    for (const on of [false, true]) {
      sink.enabled = on;
      jest.useFakeTimers({ now: new Date(now) });
      const f = await visitHealthFixture();
      let view: Awaited<ReturnType<typeof render>> | undefined;
      try {
        await f.save();
        const { database, statements } = overviewTraceDatabase(
          f.database,
          /^$/,
          () => false,
        );
        view = await renderOverviewVisitCard(f, database);
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
        runs.push([...statements]);
      } finally {
        await view?.unmount();
        f.close();
        jest.useRealTimers();
      }
    }
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[1]!.filter(sql => /user_version/.test(sql))).toEqual([]);
  } finally {
    sink.enabled = true;
    AppState.currentState = previous;
  }
});
