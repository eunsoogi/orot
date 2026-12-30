import '../../../test-support/mocks/conversationExecution';
import { act } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { createManualHistoryRepository } from '@orot/storage';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { captureConversationToolSources } from '../../aiFeatures/integration/captureConversationToolSources';
import {
  modelReply,
  type SaveCall,
} from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { conversationInApp } from '../testSupport/conversationInApp';
import { getRagConversationCopy } from '../copy';
import { departingApp } from '../testSupport/departingApp';
import {
  interruptSavedWrite,
  statementsWaitForOpenWrite,
  type SaveMoment,
} from '../../storage/testSupport/savedWriteMoment';
import { settle } from '../testSupport/leaveWhileRemembering';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';

type Change = 'leave' | 'lock' | 'stop' | 'expire';

const project = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const saves = {
  current: {
    words: `${project} 이 내용을 기억해 줘.`,
    call: { name: ids.currentStatement, arguments: { statement: project } },
  },
  prior: {
    before: [project],
    words: '아까 한 이야기를 남겨 둘 수 있을까요?',
    call: { name: ids.priorStatement, arguments: { userMessage: project } },
  },
  history: {
    words: '작년에 수술을 받은 것 같아요.',
    call: {
      name: ids.statedMemory,
      arguments: { userMessage: '작년에 수술을 받은 것 같아요.' },
    },
  },
} as const;
const models = [APPLE_PROVIDER_ID, 'anthropic-api'] as const;

async function runMountedStatementSave(
  providerId: string,
  input: {
    before?: readonly string[];
    words: string;
    call: SaveCall;
    spoken?: boolean;
    moment: SaveMoment;
    change: Change;
  },
) {
  let os!: ReturnType<typeof departingApp>;
  let notes!: ReturnType<typeof createManualHistoryRepository>;
  let armed = false;
  let hit = 0;
  let away = false;
  let awayCommits = 0;
  let refuseTime = false;
  let stop = () => {};
  const trigger = () => {
    hit += 1;
    if (input.change === 'stop') return stop();
    away = true;
    refuseTime = input.change === 'expire';
    if (input.change === 'lock') os.lock();
    else os.leave();
  };
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let registry!: Awaited<
    ReturnType<typeof conversationInApp>
  >['model']['registry'];
  let turn = 0;
  const f = await conversationInApp(providerId, {
    automatic: false,
    systemCall: true,
    model: {
      call: input.call,
      holdCall: Boolean(input.before?.length),
      data: {
        manualHistory: new Proxy({} as never, {
          get: (_, key) =>
            (notes as never as Record<string | symbol, unknown>)[key],
        }),
      },
    },
    execution(display) {
      os = departingApp(display.move);
      const begin = os.execution.begin.bind(os.execution);
      os.execution.begin = async id => (refuseTime ? false : begin(id));
      jest.mocked(conversationExecutionNative).mockReturnValue(os.execution);
      return os.execution;
    },
    options(g) {
      statementsWaitForOpenWrite(g.database);
      notes = createManualHistoryRepository(g.database);
      interruptSavedWrite(g.database, {
        statement: /INSERT[^;]*INTO manual_history_entries/i,
        moment: input.moment,
        armed: () => armed,
        interrupt: trigger,
        onCommit() {
          if (away) awayCommits += 1;
        },
      });
      return {
        retention: createConversationSessionRetention({
          openStorage: async () => g.storage,
          createId: () => `synthetic-stmt-${++turn}`,
          now: () => '2026-11-16T00:00:00.000Z',
          captureToolSources: (event, sessionId) =>
            captureConversationToolSources(
              event,
              registry,
              g.storage,
              sessionId,
            ),
        }),
      };
    },
  });
  registry = f.model.registry;
  const send = async (words: string) => {
    if (input.spoken)
      await act(async () => {
        f.say(words).catch(() => undefined);
      });
    else await submit(words);
    await settle();
  };
  try {
    await f.ready();
    for (const words of input.before ?? []) await send(words);
    if (input.before?.length) f.model.renewCall();
    const messagesBefore = f.session().messages.map(m => m.content);
    alert.mockClear();
    await send(input.words);
    stop = () => f.conversations().cancel(f.session().id);
    armed = true;
    if (alert.mock.calls.length) await pressAlertButton(alert, 1);
    await settle();
    const whileAwayNotes = (await f.savedNotes()).length;
    const whileAwayMessages = f.session().messages.map(m => m.content);
    away = false;
    if (input.change !== 'stop') await act(async () => os.comeBack());
    await settle();
    const { rows } = await f.database.execute(
      'SELECT status FROM conversation_requests WHERE question=?',
      [input.words],
    );
    return {
      hit,
      requestRow: rows[0]?.status,
      last: f.session().messages.at(-1),
      awayCommits,
      whileAwayNotes,
      notesAfter: (await f.savedNotes()).length,
      messagesBefore,
      whileAwayMessages,
      error: f.session().error,
    };
  } finally {
    alert.mockRestore();
    await f.close();
  }
}

const cases = (moments: readonly SaveMoment[], changes: readonly Change[]) =>
  (['current', 'prior', 'history'] as const).flatMap(save =>
    moments.flatMap(moment =>
      changes.flatMap(change =>
        models.map(provider => [save, moment, change, provider] as const),
      ),
    ),
  );
const saved = () => t('historyDisplay.savedConversationMemory');

describe('approved statement and past health history saves across departure, lock, stop and expiry', () => {
  it.each([
    ...cases(['in-write', 'after-commit'], ['leave', 'lock']),
    ...cases(['after-commit'], ['stop', 'expire']),
  ])(
    '%s saves once without away writes on %s %s (%s)',
    async (save, moment, change, provider) => {
      const r = await runMountedStatementSave(provider, {
        ...saves[save],
        moment,
        change,
      });
      expect(r.hit).toBe(1);
      expect(r.awayCommits).toBe(0);
      // A write that the departure undid is not repeated until the return.
      expect(r.whileAwayNotes).toBe(moment === 'in-write' ? 0 : 1);
      expect(r.notesAfter).toBe(1);
      // A stop really ends the stored request before the save is confirmed.
      if (change === 'stop') expect(r.requestRow).toBe('interrupted');
      // Leaving or locking does not erase already-displayed messages.
      expect(r.whileAwayMessages.slice(0, r.messagesBefore.length)).toEqual(
        r.messagesBefore,
      );
      // After a return the turn goes on, and a history save is then told in the
      // model's own answer, as without a departure.
      if (save === 'history' && (change === 'leave' || change === 'lock'))
        expect(r.last?.content).toContain(modelReply);
      else expect(r.last?.content).toBe(saved());
      expect(r.last?.incomplete).toBeFalsy();
      expect(r.error).toBe('');
    },
    60000,
  );

  it.each(cases(['in-write'], ['stop', 'expire']))(
    '%s stores nothing on %s %s (%s)',
    async (save, moment, change, provider) => {
      const r = await runMountedStatementSave(provider, {
        ...saves[save],
        moment,
        change,
      });
      expect(r.hit).toBe(1);
      expect(r.whileAwayNotes).toBe(0);
      expect(r.notesAfter).toBe(0);
      expect(r.requestRow).toBe('interrupted');
      expect(r.last).toMatchObject({
        content: '',
        incomplete: true,
        activity:
          change === 'stop'
            ? getRagConversationCopy().progressCancelled
            : t('conversationInterruption.lease-denied'),
      });
    },
    60000,
  );

  it('handles spoken statement save on leave during the write', async () => {
    const r = await runMountedStatementSave(APPLE_PROVIDER_ID, {
      ...saves.current,
      spoken: true,
      moment: 'in-write',
      change: 'leave',
    });
    expect(r.hit).toBe(1);
    expect(r.awayCommits).toBe(0);
    expect(r.notesAfter).toBe(1);
    expect(r.last?.content).toBe(saved());
  }, 60000);
});
