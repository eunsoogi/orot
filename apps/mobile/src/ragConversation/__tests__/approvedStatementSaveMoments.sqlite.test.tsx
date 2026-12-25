import '../../../test-support/mocks/conversationExecution';
import { act } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { createManualHistoryRepository } from '@orot/storage';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { captureConversationToolSources } from '../../aiFeatures/integration/captureConversationToolSources';
import type { SaveCall } from '../../aiFeatures/integration/testSupport/rememberingModel';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { conversationInApp } from '../testSupport/conversationInApp';
import { departingApp } from '../testSupport/departingApp';
import { settle } from '../testSupport/leaveWhileRemembering';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';

type Moment = 'in-write' | 'after-commit';
type Change = 'leave' | 'lock' | 'stop';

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
    moment: Moment;
    change: Change;
  },
) {
  let os!: ReturnType<typeof departingApp>;
  let notes!: ReturnType<typeof createManualHistoryRepository>;
  let armed = false;
  let hit = 0;
  let away = false;
  let awayCommits = 0;
  let stop = () => {};
  const trigger = () => {
    armed = false;
    hit += 1;
    if (input.change === 'stop') return stop();
    away = true;
    if (input.change === 'leave') os.leave();
    else os.lock();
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
      data: {
        manualHistory: new Proxy({} as never, {
          get: (_, key) =>
            (notes as never as Record<string | symbol, unknown>)[key],
        }),
      },
    },
    execution(display) {
      os = departingApp(display.move);
      jest.mocked(conversationExecutionNative).mockReturnValue(os.execution);
      return os.execution;
    },
    options(g) {
      notes = createManualHistoryRepository(g.database);
      const run = g.database.transaction.bind(g.database);
      g.database.transaction = (async (
        work: (tx: never) => Promise<unknown>,
      ) => {
        let wrote = false;
        const result = await run((async (tx: {
          execute: (...a: unknown[]) => Promise<unknown>;
          commit: () => void;
        }) =>
          work({
            ...tx,
            commit() {
              if (away) awayCommits += 1;
              tx.commit();
            },
            async execute(sql: string, ...rest: unknown[]) {
              const value = await tx.execute(sql, ...rest);
              if (
                armed &&
                /INSERT[^;]*INTO manual_history_entries/i.test(sql)
              ) {
                wrote = true;
                if (input.moment === 'in-write') trigger();
              }
              return value;
            },
          } as never)) as never);
        if (wrote && armed && input.moment === 'after-commit') trigger();
        return result;
      }) as never;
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
    return {
      hit,
      awayCommits,
      whileAwayNotes,
      notesAfter: (await f.savedNotes()).length,
      messagesBefore,
      whileAwayMessages,
      lastContent: f.session().messages.at(-1)?.content,
      error: f.session().error,
    };
  } finally {
    alert.mockRestore();
    await f.close();
  }
}

describe('approved statement and past health history saves across departure and lock', () => {
  const matrix = (['current', 'prior', 'history'] as const).flatMap(save =>
    (['in-write', 'after-commit'] as const).flatMap(moment =>
      (['leave', 'lock'] as const).flatMap(change =>
        models.map(provider => [save, moment, change, provider] as const),
      ),
    ),
  );

  it.each(matrix)(
    '%s saves once without away writes on %s %s (%s)',
    async (save, moment, change, provider) => {
      const r = await runMountedStatementSave(provider, {
        ...saves[save],
        moment,
        change,
      });
      expect(r.hit).toBe(1);
      expect(r.awayCommits).toBe(0);
      expect(r.notesAfter).toBe(1);
      // Leaving or locking does not erase already-displayed messages.
      expect(r.whileAwayMessages.slice(0, r.messagesBefore.length)).toEqual(
        r.messagesBefore,
      );
      if (save !== 'history') {
        expect(r.lastContent).toBe(t('historyDisplay.savedConversationMemory'));
      }
      expect(r.error).toBe('');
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
    expect(r.lastContent).toBe(t('historyDisplay.savedConversationMemory'));
  }, 60000);
});
