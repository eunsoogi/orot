import '../../../test-support/mocks/localStorage';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  earlierStatement,
  leaveAtRequest,
} from '../testSupport/unsavableWaitConversation';

const project = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const call = { name: appDataReads.memory, arguments: { query: '프로젝트' } };

describe.each([
  { place: 'on-device', remoteProcessing: false },
  { place: 'cloud', remoteProcessing: true },
])('leaving the app at a request ($place model)', ({ remoteProcessing }) => {
  /** The run is stopped at the end, so a failed check cannot leave it open. */
  const leaving = async (
    check: (f: Awaited<ReturnType<typeof leaveAtRequest>>) => Promise<void>,
  ) => {
    const f = await leaveAtRequest({
      remoteProcessing,
      question: project,
      calls: [call],
    });
    try {
      await check(f);
    } finally {
      f.stop();
      await f.pending;
      f.close();
    }
  };

  test('it stays open, is asked once and keeps what was said once', () =>
    leaving(async f => {
      const left = await f.progress();
      expect(left.busy).toBe(true);
      expect(left.error).toBeFalsy();
      expect(left.checkpoints).toBeLessThan(12);
      expect(f.app.heldLeases()).toBe(0);
      f.app.lock();
      expect(await f.progress()).toEqual(left);
      if (left.asked) {
        // Coming back alone decides nothing, and leaving again changes nothing.
        f.app.comeBack();
        expect(await f.progress()).toEqual(left);
        expect(f.app.heldLeases()).toBe(1);
        f.app.leave();
        f.app.lock();
        expect(await f.progress()).toEqual(left);
        expect(f.app.heldLeases()).toBe(0);
      }
      expect(await f.savedNotes()).not.toContain(project);
      f.app.comeBack();
      f.decide();
      await f.pending;
      const answered = await f.progress();
      expect(answered).toMatchObject({ busy: false, asked: left.asked });
      expect(answered.error).toBeFalsy();
      expect(answered.shown.slice(0, left.shown.length)).toEqual(left.shown);
      expect(answered.shown.length).toBeGreaterThan(left.shown.length);
      expect((await f.savedNotes()).filter(note => note === project)).toEqual([
        project,
      ]);
    }));

  test('it is an interrupted request after a restart', () =>
    leaving(async f => {
      const left = await f.progress();
      expect(left.shown).toContain(earlierStatement);
      expect(await f.restart()).toEqual({
        status: 'interrupted',
        reason: 'process-interrupted',
      });
      expect(await f.progress()).toEqual(left);
    }));
});
