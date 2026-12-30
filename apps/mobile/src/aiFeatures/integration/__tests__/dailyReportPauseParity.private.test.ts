import { answerNotice } from '../../../ragConversation/answerNotices';
import { AppState } from 'react-native';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { dailyReportSupplement } from '../dailyReportSupplement';
import * as supplementRun from '../dailyReportSupplementRun';
import * as reportContext from '../selectedAppleReportContext';
import { storedOverseasSelection } from '../../../privacy/testSupport/storedOverseasSelection';
import { prepareLinkedRows } from '../testSupport/dailyLinkedRows';
import {
  dailyPauseModel,
  mockPauseOwner,
  pauseContextWindow,
} from '../testSupport/dailyPauseModels';
import { reportRequest } from '../testSupport/dailyReportFailureStageFixtures';
import {
  pauseDailyConversation,
  warmCheckpoints,
} from '../testSupport/pauseDailyConversation';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../../agent/execution/overseasTransferSelection'),
);
jest.mock('../../../providers/selection/keychainSelectionStore', () => ({
  ...jest.requireActual('../../../providers/selection/keychainSelectionStore'),
  providerSelectionStore: {
    load: async () => mockPauseOwner.selection,
    liveWitness: () => () => mockPauseOwner.selected,
    subscribeChanges: () => () => {},
  },
}));
jest.mock('../../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: async () => ({
    epoch: 'epoch-1',
    isCurrent: () => true,
    subscribe: () => () => {},
  }),
}));
jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: () => ({
    current: async () =>
      mockPauseOwner.consent ? { generation: 'gen-1' } : null,
    witness: () => () => mockPauseOwner.consent,
  }),
}));
jest.mock('../../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
  ),
);

type Kind = Parameters<typeof dailyPauseModel>[0];
type Rows = Awaited<ReturnType<typeof prepareLinkedRows>>;
const kinds = ['on-device', 'cloud'] as const;
const documentText = 'PAUSED_DOCUMENT_BODY clinical excerpt text. '.repeat(12);

let overseas: ReturnType<typeof storedOverseasSelection>;
beforeEach(async () => {
  AppState.currentState = 'active';
  overseas = storedOverseasSelection();
  await overseas.choose(true);
});
afterEach(() => {
  jest.restoreAllMocks();
  overseas.close();
});

/** The same synthetic day, run without a pause or resumed after `whilePaused`. */
async function run(
  kind: Kind,
  reads: readonly string[],
  whilePaused?: (rows: Rows) => unknown,
) {
  return withMigratedDatabase(async ({ database }) => {
    const rows = await prepareLinkedRows(database);
    await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(undefined, 'Synthetic checkup', documentText),
      '2035-01-01T00:00:00+00:00',
      '2035-01-01T06:00:00.000Z',
    );
    const model = dailyPauseModel(kind, database, reads);
    if (!whilePaused)
      return {
        ...model,
        output: await model.service(reportRequest()),
        checkpoints: [],
      };
    const paused = await pauseDailyConversation(database, model.service);
    expect(model.requests).toHaveLength(0);
    expect(paused.resume()).toBeDefined();
    const checkpoints = await warmCheckpoints(database);
    await whilePaused(rows);
    paused.resume()?.();
    await paused.pending;
    return { ...model, output: paused.output(), checkpoints };
  });
}

test('a paused report resumes with one model call and the same result with every model', async () => {
  const resumed = [];
  for (const kind of kinds) {
    const paused = await run(kind, [], () => {});
    expect(paused.requests).toHaveLength(1);
    if (paused.output?.status !== 'completed') throw new Error('No report');
    // Only a model that sends data off the device needs the saved consent.
    expect(paused.grantRead).toHaveBeenCalledTimes(kind === 'cloud' ? 2 : 0);
    const { provider, ...context } = paused.output.context;
    expect(provider.providerId).toBe(mockPauseOwner.selection.providerId);
    resumed.push({ ...paused.output, context });
  }
  expect(resumed[1]).toEqual(resumed[0]);
});

test.each(kinds)(
  'the resumed %s report keeps its documents, linked reads and window',
  async kind => {
    const reads = [appDataReads.documents, appDataReads.memory];
    const contexts = jest.spyOn(reportContext, 'selectedAppleReportContext');
    const direct = await run(kind, reads);
    const paused = await run(kind, reads, () => {});
    expect(direct.output?.status).toBe('completed');
    expect(paused.output).toEqual(direct.output);
    // Quote selection and both reads reach the model exactly as without a pause.
    expect(paused.requests).toEqual(direct.requests);
    expect(paused.requests).toHaveLength(4);
    expect(JSON.stringify(paused.requests)).toContain('PAUSED_DOCUMENT_BODY');
    expect(paused.owned).toEqual(direct.owned);
    expect(paused.owned).toEqual(
      kind === 'on-device' ? [true, true, true, true] : [],
    );
    // Without a pause, for the resumed report and for its opening reply.
    expect(
      contexts.mock.results.map(result => result.value?.measuredWindow),
    ).toEqual(
      Array(3).fill(kind === 'on-device' ? pauseContextWindow : undefined),
    );
  },
);

test.each(kinds)(
  'the %s report resumes with the day notes it was prepared with',
  async kind => {
    const note = answerNotice('evidenceSource.mealNotUsed', { count: 1 });
    jest
      .spyOn(supplementRun, 'runDailyReportWithSupplement')
      .mockImplementation(async input =>
        input.run(
          dailyReportSupplement({
            observations: [],
            presentation: { sources: [], omission: note },
            day: input.day,
            current: () => true,
            reprove: async () => true,
          }),
        ),
      );
    const paused = await run(kind, [], () => {});
    expect(paused.requests).toHaveLength(1);
    expect(paused.output?.status).toBe('completed');
    expect(JSON.stringify(paused.output)).toContain(note);
  },
);

test('withdrawn consent stops only the resume that sends data off the device', async () => {
  const withdraw = () => {
    mockPauseOwner.consent = false;
  };
  const local = await run('on-device', [], withdraw);
  expect(local.output?.status).toBe('completed');
  const cloud = await run('cloud', [], withdraw);
  expect(cloud.output).toEqual({ status: 'failed', code: 'consent_required' });
  expect(cloud.requests).toHaveLength(0);
});

test('an unselected overseas row stops only the resume that sends data off the device', async () => {
  const unselect = () => overseas.choose(false);
  const local = await run('on-device', [], unselect);
  expect(local.output?.status).toBe('completed');
  await overseas.choose(true);
  const cloud = await run('cloud', [], unselect);
  expect(cloud.output?.status).toBe('failed');
  // Not even the opening reply of the conversation.
  expect(cloud.sent).toHaveLength(0);
});

test.each(kinds)(
  'a changed selection does not resume the %s report',
  async kind => {
    const paused = await run(kind, [], () => {
      mockPauseOwner.selected = false;
    });
    expect(paused.output).toEqual({ status: 'failed', code: 'error' });
    expect(paused.requests).toHaveLength(0);
  },
);

test.each(kinds)(
  'a memory deleted while the %s report is paused is not read after the resume',
  async kind => {
    let memory: Rows['memory'] | undefined;
    const reads = [appDataReads.memory];
    const kept = await run(kind, reads, () => {});
    expect(JSON.stringify(kept.requests)).toContain('linkedAt');
    const paused = await run(kind, reads, async rows => {
      memory = rows.memory;
      await rows.memories.tombstone(rows.memory.id);
    });
    const sent = JSON.stringify(paused.requests);
    expect(sent).not.toContain('linkedAt');
    expect(sent).not.toContain(memory!.text);
    expect(sent).not.toContain(memory!.id);
    expect(paused.output?.status).toBe('completed');
    // The pause record has no column that could hold any text.
    expect(paused.checkpoints).toEqual([
      {
        request_id: expect.any(String),
        fingerprint: expect.stringMatching(/^[\w:-]+$/u),
        phase: 'paused',
      },
    ]);
    const saved = JSON.stringify(paused.checkpoints);
    for (const text of [memory!.text, memory!.id, 'private', '합성', '72'])
      expect(saved).not.toContain(text);
  },
);
