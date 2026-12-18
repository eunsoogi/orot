import { fireEvent, render, screen } from '@testing-library/react-native';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { finishRagConversation } from '../../aiFeatures/integration/finishRagConversation';
import {
  acceptPossibilityCreation,
  armPossibilityAttempt,
} from '../../conversationTools/possibilityOriginalReceipt';
import { markPossibilityConsultedOutcome } from '../../conversationTools/possibilityConsultedSources';
import { createConversationTurnRetention } from '../../ragConversation/conversationTurnRetention';
import { answer as sections } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { GeneratedReportContent } from '../GeneratedReportContent';
import { readConversationReportEvidence } from '../conversationReportEvidence';
import type { GeneratedReportCitationSelection } from '../types';

jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../storage/secureConversationArchiveDatabase', () => ({
  openLocalConversationArchiveDatabase: jest.fn(),
}));

const title = '분석에 참고한 출처';
const question = 'Synthetic possibility request';
const answer = Object.values(sections).join('\n');
const ranges = Object.values(sections).reduce<
  readonly (readonly [number, number])[]
>((all, text) => {
  const start = (all.at(-1)?.[1] ?? -1) + 1;
  return [...all, [start, start + text.length]];
}, []);

test('a consulted source belongs to its exact saved Possibility report and existing source target', async () => {
  const f = await setup();
  const database = guardedNativeDatabase(f.db);
  const signal = new AbortController();
  let owned = true;
  const current = () => owned;
  const owner = (db: typeof database) => current() && database === db;
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockImplementation(owner);
  jest.mocked(openLocalConversationArchiveDatabase).mockResolvedValue(database);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    confirmAvailable: async () => owned,
    readAvailability: async () => owned,
    subscribeToLoss: () => () => {},
  });
  const write = async (id: string, witness: 'final' | 'not_in_final') => {
    const context = {
      intent: 'possibilities' as const,
      entryKey: 'synthetic-possibility-entry',
      typedPossibilityReport: true as const,
    };
    armPossibilityAttempt(context, question);
    const generated = acceptPossibilityCreation(
      { status: 'answer' as const, answer, citations: [f.item] },
      context,
      question,
      answer,
      ranges,
    );
    const outcome = markPossibilityConsultedOutcome(
      generated,
      witness === 'final' ? [f.item] : [],
    );
    const retention = createConversationTurnRetention({
      storage: f.storage,
      sessionId: 'selected',
      turnId: id,
      createdAt: date,
    });
    await retention.startRequest(question, signal.signal);
    const bridge = createConversationRetentionBridge({
      question,
      entryContext: context,
      registry: f.registry,
      providerId: 'synthetic',
      modelId: 'synthetic',
      signal: signal.signal,
      observer: { onRetentionCandidate: retention.save },
    });
    bridge.onValidatedEvidence([f.item]);
    await finishRagConversation({
      outcome,
      retention: bridge,
      signal: signal.signal,
      publicSearch: { status: 'unavailable', keySearchUnavailable: true },
      continuation: false,
    });
  };
  const open = (id: string) =>
    readConversationReportEvidence(
      database,
      {
        key: 'conversation:' + id,
        id,
        createdAt: date,
        origin: 'conversation',
        kind: 'possibilities',
        unavailable: false,
      },
      signal.signal,
      { isCurrentDatabase: owner, retireSelection: jest.fn() },
      current,
    );
  try {
    await write('legacy-source', 'not_in_final');
    await write('exact-source', 'final');
    const [legacy, exact] = await f.storage.readSessionMany('selected', 0, [
      'legacy-source',
      'exact-source',
    ]);
    expect(legacy?.possibilityOriginal).toMatchObject({ version: 1 });
    expect(exact?.possibilityOriginal).toEqual(legacy?.possibilityOriginal);
    expect(exact?.possibilityConsultedSources).toMatchObject({ version: 1 });
    expect(legacy?.possibilityConsultedSources).toBeUndefined();
    // A copy of the proof on a different protected row is not the same report.
    await f.save('borrowed-source', {
      ...exact!,
      id: 'borrowed-source',
    });
    const legacyDetail = await open('legacy-source');
    const borrowed = await open('borrowed-source');
    expect(legacyDetail?.conversationPossibility).toEqual(
      borrowed?.conversationPossibility,
    );
    expect(legacyDetail?.conversationSources?.consulted).not.toBe(true);
    expect(borrowed?.conversationSources?.consulted).not.toBe(true);
    const reopened = await open('exact-source');
    expect(reopened?.conversationSources?.consulted).toBe(true);
    expect(reopened?.conversationSources?.citations).toHaveLength(1);
    if (!reopened) throw new Error('Missing committed Possibility report.');
    const openCitation = jest.fn();
    const view = await render(
      <GeneratedReportContent
        detail={reopened}
        onOpenCitation={openCitation}
      />,
    );
    try {
      expect(screen.getByRole('header', { name: title })).toBeVisible();
      for (const text of Object.values(sections))
        expect(screen.getByText(text)).toBeTruthy();
      const chip = screen.getByTestId('generated-report-source-citation-0');
      await fireEvent.press(chip);
      const selection = openCitation.mock
        .calls[0]![0] as GeneratedReportCitationSelection;
      const { target, ordinal } = selection;
      expect(target).toEqual({
        sessionId: 'selected',
        sessionVersion: 0,
        turnId: 'exact-source',
        createdAt: date,
      });
      if (!('sessionId' in target))
        throw new Error('Not an archived turn source.');
      const readSelected = () =>
        f.storage.readSelectedArchivedCitation(
          target.sessionId,
          target.sessionVersion,
          target.turnId,
          target.createdAt,
          ordinal,
        );
      expect((await readSelected())?.reference).toEqual(exact?.citations?.[0]);
      expect((await readSelected())?.reference.evidenceId).not.toBe(
        f.item.evidenceId,
      );
      await database.execute(
        'UPDATE conversation_artifact_sessions SET hidden=1 WHERE id=?',
        ['selected'],
      );
      await expect(readSelected()).rejects.toThrow(
        'Conversation is unavailable.',
      );
      owned = false;
      await view.rerender(
        <GeneratedReportContent
          detail={reopened}
          onOpenCitation={openCitation}
        />,
      );
      expect(screen.queryByRole('header', { name: title })).toBeNull();
      expect(
        screen.queryByTestId('generated-report-source-citation-0'),
      ).toBeNull();
      expect(await open('exact-source')).toBeNull();
    } finally {
      await view.unmount();
    }
  } finally {
    signal.abort();
    f.close();
  }
});
