import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../testSupport/mockReviewPermission';
import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import * as conflicts from '../../agent/encounter/conflicts';
import * as sessions from '../../agent/encounter/reviewSession';
import { createCredentialMutationOwner } from '../../agent/execution/credentialMutation';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { fixture } from '../testSupport/longReviewHarness';
import {
  buttons,
  expectStatus,
  openReviewPanel,
  type requestFails,
} from '../testSupport/reviewPanelStart';

const remoteLanes = ['pcc', 'plan', 'api-0'] as const;
type Panel = Awaited<ReturnType<typeof openReviewPanel>>;
type Change = 'selection' | 'permission' | 'credential';

afterEach(() => jest.restoreAllMocks());

/** The app's own selection owner; only the stored value stays synthetic. */
function liveSelection() {
  const owner = createCredentialMutationOwner();
  jest
    .spyOn(providerSelectionStore, 'liveWitness')
    .mockImplementation(() => owner.capture());
  jest
    .spyOn(providerSelectionStore, 'subscribeChanges')
    .mockImplementation(listener => owner.subscribe(listener));
  return () => owner.begin()();
}

const steps = {
  /** The answer is accepted, and no pending checkpoint is stored yet. */
  'before the checkpoint': (act: () => Promise<void>) => {
    const original = conflicts.encounterConflicts;
    jest
      .spyOn(conflicts, 'encounterConflicts')
      .mockImplementationOnce(async (...args) => {
        await act();
        return original(...args);
      });
  },
  /** The first session read after the start: the checkpoint is stored. */
  'after the checkpoint': (act: () => Promise<void>) => {
    const original = sessions.createEncounterReviewSessions;
    let once = true;
    jest
      .spyOn(sessions, 'createEncounterReviewSessions')
      .mockImplementation((...args) => {
        const owner = original(...args);
        return {
          ...owner,
          async read() {
            if (once) {
              once = false;
              await act();
            }
            return owner.read();
          },
        };
      });
  },
};
const names = Object.keys(steps) as (keyof typeof steps)[];

async function startAndLose(
  panel: Panel,
  step: keyof typeof steps,
  changes: readonly Change[],
) {
  const change = {
    selection: async () => changeSelection(),
    permission: async () => {
      await panel.authority.revoke();
    },
    credential: async () => panel.changeCredential(),
  };
  const changeSelection = liveSelection();
  const act = jest.fn(async () => {
    expect(panel.sends()).toBe(1);
    for (const name of changes) await change[name]();
  });
  steps[step](act);
  await panel.press('start');
  expect(act).toHaveBeenCalledTimes(1);
}

const checkpoints = async () =>
  (
    await fixture
      .database()
      .execute(
        "SELECT thread_id FROM langgraph_checkpoints WHERE thread_id LIKE 'encounter:%' UNION ALL SELECT thread_id FROM langgraph_checkpoint_writes WHERE thread_id LIKE 'encounter:%'",
      )
  ).rows.length;

const losses = remoteLanes.flatMap(lane =>
  (
    [
      ['selection', 'permission'],
      ['permission', 'selection'],
      ['selection', 'credential'],
      ['credential', 'selection'],
    ] as const
  ).map(changes => [lane, ...changes] as const),
);

describe.each(names)('a short search, %s', step => {
  test.each(rowsOf(names, step, losses))(
    '%s: a changed %s and %s drop the answer',
    async (lane, ...changes) => {
      const panel = await openReviewPanel(lane, 8);
      try {
        await startAndLose(panel, step, changes);
        expectStatus('unavailable');
        expect(buttons().map(([id]) => id)).not.toContain('encounter-save');
        expect(await checkpoints()).toBe(0);

        await panel.reopen();
        expectStatus('unavailable');
        expect(buttons().map(([id]) => id)).not.toContain('encounter-save');
        expect(panel.sends()).toBe(1);
        expect(await fixture.rows()).toEqual([]);
      } finally {
        await panel.close();
      }
    },
  );

  // What a changed selection alone does is #4546 and stays as it is.
  test.each(rowsOf(names, step, remoteLanes))(
    '%s: a changed selection alone keeps the candidates',
    async lane => {
      const panel = await openReviewPanel(lane, 8);
      try {
        await startAndLose(panel, step, ['selection']);
        expectStatus('pending');
        await panel.reopen();
        expectStatus('pending');
        await panel.press('save');
        expectStatus('saved');
        expect(await fixture.rows()).toHaveLength(1);
      } finally {
        await panel.close();
      }
    },
  );
});

test.each(remoteLanes)(
  '%s: a dropped answer leaves an earlier saved review alone',
  async lane => {
    const panel = await openReviewPanel(lane, 8);
    // The second search gets the same usable answer.
    let usable: Awaited<ReturnType<typeof requestFails>> | undefined;
    panel.answerWith(async (_, normal) => (usable ??= await normal()));
    try {
      await panel.press('start');
      await panel.press('save');
      const saved = await fixture.rows();
      expect(saved).toHaveLength(1);
      const kept = await checkpoints();
      expect(kept).toBeGreaterThan(0);

      const changeSelection = liveSelection();
      steps['after the checkpoint'](async () => {
        changeSelection();
        await panel.authority.revoke();
      });
      await panel.press('start');
      expectStatus('unavailable');
      expect(await checkpoints()).toBe(kept);
      expect(await fixture.rows()).toEqual(saved);
    } finally {
      await panel.close();
    }
  },
);
