import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { createManualHistoryRepository } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { confirmAuthoredMemoryTerminal } from '../../../storage/conversationAuthoredMemoryTerminal';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { conversationAuthoredMemoryAction } from '../conversationAuthoredMemoryAction';
import type { AiFeatureLocalData } from '../localData';

const statement = '라일락 프로젝트의 데모는 매주 금요일이에요.';
const question = `${statement} 앞으로도 이 일정을 잊지 않았으면 해요.`;
const proposal = { statement };
const operation = { operationRunId: 'authored-run', operationKey: 'tool-1' };

async function fixture({
  allow = true,
  persisted = question,
  version = 4,
}: { allow?: boolean; persisted?: string; version?: number } = {}) {
  const f = await openMigratedConnection(createHealthEvidenceTestDatabase());

  await f.database.execute(
    'CREATE TABLE conversation_artifact_sessions (id TEXT PRIMARY KEY, version INTEGER, hidden INTEGER)',
  );
  await f.database.execute(
    'CREATE TABLE conversation_requests (id TEXT PRIMARY KEY, session_id TEXT, session_version INTEGER, question TEXT, status TEXT)',
  );
  await f.database.execute(
    "INSERT INTO conversation_artifact_sessions VALUES ('session', 4, 0)",
  );
  await f.database.execute(
    "INSERT INTO conversation_requests VALUES ('request', 'session', 4, ?, 'active')",
    [persisted],
  );
  const confirmHistorySave = jest.fn(async () => allow);
  const save = jest.fn(
    (
      input: Parameters<typeof saveConversationHealthHistory>[1],
      signal: AbortSignal,
    ) => saveConversationHealthHistory(f.database, input, signal),
  );
  let current = true;
  const observer = {
    inputOrigin: 'composer' as const,
    retentionSession: { id: 'session', version },
    retentionRequestId: 'request',
    confirmHistorySave,
  };
  const data = {
    saveConversationHistory: save,
    confirmAuthoredMemoryTerminal: (
      input: Parameters<typeof confirmAuthoredMemoryTerminal>[1],
      signal: AbortSignal,
    ) => confirmAuthoredMemoryTerminal(f.database, input, signal),
  } as unknown as AiFeatureLocalData;
  let notify: () => void = () => {};
  const unwatch = jest.fn();
  const terminal = {
    runId: operation.operationRunId,
    owner: {
      providerId: 'synthetic-tools',
      modelId: 'synthetic',
      current: () => current,
      recheck: async () => current,
      watch(listener: () => void) {
        notify = listener;
        return unwatch;
      },
    },
  };
  const boundary = (
    automatic?: Parameters<
      typeof conversationAuthoredMemoryAction
    >[0]['automatic'],
  ) =>
    conversationAuthoredMemoryAction({
      data,
      observer,
      question,
      terminal,
      automatic,
    });
  return {
    ...f,
    confirmHistorySave,
    save,
    observer,
    data,
    terminal,
    unwatch,
    notify: () => notify(),
    boundary,
    retire: () => {
      current = false;
    },
    notes: createManualHistoryRepository(f.database),
  };
}

function invocation(signal: AbortSignal, input = proposal) {
  return { input, signal, ...operation };
}

it('uses one exact reviewed authored statement and never returns the note as evidence', async () => {
  const f = await fixture();
  try {
    const {
      actions: [tool],
      receipt,
      confirmTerminal,
    } = f.boundary();
    const signal = new AbortController().signal;
    expect(tool.parseInput(proposal)).toEqual(proposal);
    expect(await tool.authorize(proposal, signal, operation)).toBe(true);
    expect(f.confirmHistorySave).toHaveBeenCalledWith(statement, signal);
    await expect(tool.execute(invocation(signal))).resolves.toEqual({
      items: [],
      coverage: [],
      conflicts: [],
    });
    // The write alone proves nothing until the stored entry is read back.
    expect(receipt()).toBe('not_saved');
    expect(
      await confirmTerminal?.({
        ...invocation(signal),
        toolId: tool.id,
        toolVersion: tool.version,
      }),
    ).toMatchObject({ committed: true });
    expect(receipt()).toBe('saved');
    expect((await f.notes.list()).map(note => note.details)).toEqual([
      statement,
    ]);
    expect(await f.notes.listEvidence()).toEqual([]);
    await expect(tool.execute(invocation(signal))).rejects.toThrow();
    expect(f.save).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

it.each(['decline', 'stale', 'changed', 'retired', 'substituted'] as const)(
  'does not commit a note after %s',
  async mode => {
    const f = await fixture({
      allow: mode !== 'decline',
      persisted:
        mode === 'changed' ? 'Unrelated currently stored text.' : question,
      version: mode === 'stale' ? 3 : 4,
    });
    try {
      const {
        actions: [tool],
        receipt,
      } = f.boundary();
      const signal = new AbortController().signal;
      expect(await tool.authorize(proposal, signal, operation)).toBe(
        mode !== 'decline',
      );
      if (mode === 'retired') f.retire();
      const value =
        mode === 'substituted'
          ? { statement: '앞으로도 이 일정을 잊지 않았으면 해요.' }
          : proposal;
      await expect(tool.execute(invocation(signal, value))).rejects.toThrow();
      expect(receipt()).toBe('not_saved');
      expect(await f.notes.list()).toEqual([]);
    } finally {
      f.close();
    }
  },
);

it('offers no canned-shortcut action and refuses fabricated, repeated, quoted or secret input', async () => {
  const f = await fixture();
  try {
    const actionsFor = (
      text: string,
      inputOrigin: 'composer' | 'shortcut' = 'composer',
    ) =>
      conversationAuthoredMemoryAction({
        data: f.data,
        observer: { ...f.observer, inputOrigin },
        question: text,
        terminal: f.terminal,
      }).actions;
    expect(actionsFor(question, 'shortcut')).toEqual([]);
    expect(
      actionsFor(question)[0].parseInput({ statement: statement.slice(0, -1) }),
    ).toBeUndefined();
    for (const text of [
      `${statement} ${statement}`,
      `“${statement}” ${question}`,
      `${question} 비밀번호 값은 합성값이에요.`,
      `취소된 계획: ${statement}`,
      `2026-11-25 18:30: ${statement}`,
      `기억하지 마: ${statement}`,
      `API key: ${statement}`,
      `https://example.test: ${statement}`,
      `기억해줘: 취소된 계획: ${statement}`,
      `기억해줘: ${statement} 보관하지 마세요.`,
      `기억해줘: “${statement}”`,
      `기억해줘: ${statement} ${statement}`,
      `과거 건강 기록으로 저장해: ${statement}`,
      `save as past health history: ${statement}`,
    ])
      expect(actionsFor(text)[0].parseInput(proposal)).toBeUndefined();
    expect(f.confirmHistorySave).not.toHaveBeenCalled();
    expect(f.save).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

it.each([
  ['the model changes and returns', 'retire'],
  ['another run approves', 'other-run'],
] as const)('refuses the save when %s', async (_case, mode) => {
  const f = await fixture();
  try {
    if (mode === 'retire')
      f.confirmHistorySave.mockImplementationOnce(async () => {
        f.notify();
        return true;
      });
    const { actions, receipt } = f.boundary();
    const [tool] = actions;
    const signal = new AbortController().signal;
    expect(
      await tool.authorize(proposal, signal, {
        ...operation,
        ...(mode === 'other-run' ? { operationRunId: 'another-run' } : {}),
      }),
    ).toBe(false);
    if (mode === 'retire') expect(f.unwatch).toHaveBeenCalledTimes(1);
    else expect(f.confirmHistorySave).not.toHaveBeenCalled();
    expect(receipt()).not.toBe('saved');
    expect(await f.notes.list()).toEqual([]);
  } finally {
    f.close();
  }
});

it.each([true, false])(
  'an explicit request is confirmed only when it is not saved automatically: %s',
  async allowed => {
    const f = await fixture();
    try {
      const automatic = jest.fn(async () =>
        allowed ? ({ current: () => true } as never) : undefined,
      );
      const { actions } = f.boundary(automatic);
      const signal = new AbortController().signal;
      expect(await actions[0].authorize(proposal, signal, operation)).toBe(
        true,
      );
      expect(automatic).toHaveBeenCalledWith(statement, signal);
      expect(f.confirmHistorySave).toHaveBeenCalledTimes(allowed ? 0 : 1);
    } finally {
      f.close();
    }
  },
);
