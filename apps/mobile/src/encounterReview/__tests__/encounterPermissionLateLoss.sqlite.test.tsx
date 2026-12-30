import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../testSupport/mockReviewPermission';
import '../../../test-support/mocks/conversationExecution';
import { pairRows } from '../../../test-support/pairRows';
import * as conflicts from '../../agent/encounter/conflicts';
import * as sessions from '../../agent/encounter/reviewSession';
import * as display from '../settledEncounterDisplay';
import * as proof from '../proveLongEncounterPending';
import { fixture } from '../testSupport/longReviewHarness';
import {
  buttons,
  expectStatus,
  lanes,
  openReviewPanel,
  requestFails,
} from '../testSupport/reviewPanelStart';

const remoteLanes = ['pcc', 'plan', 'api-0'] as const;
type Panel = Awaited<ReturnType<typeof openReviewPanel>>;
const pages = (count: number) => Math.ceil(count / 8);
type Hook = (panel: Panel, act: () => Promise<void>) => void;

afterEach(() => jest.restoreAllMocks());

/** Runs `act` once after the answer arrived, before or after the wrapped step. */
function around<T extends object, K extends keyof T & string>(
  owner: T,
  name: K,
  when: 'before' | 'after',
): Hook {
  return (_, act) => {
    const target = owner as Record<string, (...args: unknown[]) => unknown>;
    const original = target[name]!;
    let pending = true;
    jest.spyOn(target, name).mockImplementation(async (...args) => {
      const first = pending;
      pending = false;
      if (first && when === 'before') await act();
      const result = await original(...args);
      if (first && when === 'after') await act();
      return result;
    });
  };
}

/** The first session read after the answer: the pending checkpoint is stored. */
const sessionReadback: Hook = (panel, act) => {
  let answered = false;
  panel.answerWith(async (_, normal) => {
    const answer = await normal();
    answered = true;
    return answer;
  });
  const original = sessions.createEncounterReviewSessions;
  jest
    .spyOn(sessions, 'createEncounterReviewSessions')
    .mockImplementation((...args) => {
      const owner = original(...args);
      return {
        ...owner,
        async read() {
          if (answered) {
            answered = false;
            await act();
          }
          return owner.read();
        },
      };
    });
};

const shortSteps: [string, Hook][] = [
  [
    'conflicts are looked up',
    around(conflicts, 'encounterConflicts', 'before'),
  ],
  ['the stored session is read back', sessionReadback],
];
const longSteps: [string, Hook][] = [
  [
    'the evidence is proved',
    around(proof, 'proveLongEncounterPending', 'before'),
  ],
  ['the proof is done', around(proof, 'proveLongEncounterPending', 'after')],
  ['the session is read back', sessionReadback],
  [
    'the display is prepared',
    around(display, 'prepareLongEncounterDisplay', 'before'),
  ],
];

const steps = [
  ...shortSteps.map(step => [8, ...step] as const),
  ...longSteps.map(step => [9, ...step] as const),
];

test.each(
  pairRows(steps, remoteLanes).map(([step, lane]) => [...step, lane] as const),
)(
  '%i segments, permission withdrawn while %s: the answer is dropped',
  async (count, _step, hook, lane) => {
    const panel = await openReviewPanel(lane, count);
    try {
      const revoke = jest.fn(() => panel.authority.revoke());
      hook(panel, async () => {
        await revoke();
      });
      await panel.press('start');
      expect(revoke).toHaveBeenCalledTimes(1);
      expectStatus('consent-denied');
      expect(buttons()).toEqual([['encounter-start', false]]);
      expect(panel.sends()).toBe(pages(count));
      expect(await fixture.rows()).toEqual([]);

      // Opening the recording again must not bring the dropped answer back.
      jest.restoreAllMocks();
      await panel.reopen();
      expectStatus('unavailable');
      expect(panel.sends()).toBe(pages(count));
      expect(buttons().map(([id]) => id)).not.toContain('encounter-save');
      expect(await fixture.rows()).toEqual([]);
    } finally {
      await panel.close();
    }
  },
);

test.each([
  ['plan', 8, shortSteps[0]![1]],
  ['api-0', 8, shortSteps[1]![1]],
  ['plan', 9, longSteps[0]![1]],
  ['api-0', 9, longSteps[3]![1]],
] as const)(
  'a %s credential that changes after the answer drops it (%i segments)',
  async (lane, count, hook) => {
    const panel = await openReviewPanel(lane, count);
    try {
      hook(panel, async () => panel.changeCredential());
      await panel.press('start');
      expectStatus('consent-denied');
      expect(panel.sends()).toBe(pages(count));
      expect(await fixture.rows()).toEqual([]);
    } finally {
      await panel.close();
    }
  },
);

test.each(lanes)(
  'a finished short search with %s keeps its candidates when it is opened again',
  async lane => {
    const panel = await openReviewPanel(lane, 8);
    const watching = new Set<object>();
    const subscribe = panel.authority.subscribe;
    jest.spyOn(panel.authority, 'subscribe').mockImplementation(listener => {
      const watch = {};
      watching.add(watch);
      const stop = subscribe(listener);
      return () => {
        watching.delete(watch);
        stop();
      };
    });
    try {
      await panel.press('start');
      expectStatus('pending');
      expect(watching.size).toBe(0);
      await panel.reopen();
      expectStatus('pending');
    } finally {
      await panel.close();
    }
  },
);

describe('a short recording whose search lost its permission', () => {
  test.each(
    pairRows(remoteLanes, [
      ['before the request', 'revoked'],
      ['with a usable answer', undefined],
      ['with a failed request', requestFails],
    ] as const).map(([lane, row]) => [lane, ...row] as const),
  )('%s, %s: opens again without naming a failed request', async (...row) => {
    const [lane, , how] = row;
    const panel = await openReviewPanel(
      lane,
      8,
      how === 'revoked' ? { authority: how } : {},
    );
    try {
      if (how !== 'revoked')
        panel.answerWith(async (_, normal) => {
          const answer = await (how ?? normal)();
          await panel.authority.revoke();
          return answer;
        });
      await panel.press('start');
      expectStatus('consent-denied');
      const sent = panel.sends();
      await panel.reopen();
      expectStatus('unavailable');
      expect(panel.sends()).toBe(sent);
      expect(await fixture.rows()).toEqual([]);
    } finally {
      await panel.close();
    }
  });
});
