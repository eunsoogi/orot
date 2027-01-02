import type { SqlDatabase } from '@orot/storage';
import { t } from '../../../i18n';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';
import {
  signal,
  type PromptSession,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { postText, summaryText } from './remoteConversationHttp';

/** The same stored missing-research link as the existing quiet closure
 * regression. The canonical owner, not a mocked decision, excludes it. */
export async function seedQuietClosedDialogue(
  { storage, session }: PromptSession,
  db: SqlDatabase,
) {
  await db.execute(
    'INSERT OR IGNORE INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES (?, ?, ?)',
    ['turn-20', 'generated_research', 'research-77'],
  );
  const visible = Array.from({ length: 20 }, (_, i) => ({
    id: `turn-${i + 1}`,
    question: `Synthetic question turn-${i + 1}`,
  }));
  const window = await storage.readProtectedPromptHistoryWindow(
    session.id,
    session.version,
    visible.map(({ id }) => id),
    signal,
  );
  expect(window?.quietlyClosed).toEqual([visible[19]]);
  expect(window?.hasClosedTurns).toBe(true);
  expect(window?.turns.map(({ id }) => id)).toEqual(
    visible.slice(0, -1).map(({ id }) => id),
  );
  return visible;
}

export async function expectColdRemoteDialogue(input: {
  mode: string;
  request: ApiHttpRequest;
  saved: { historicalDialogueParents?: readonly unknown[] } | null | undefined;
  result: Promise<unknown>;
}) {
  const { mode, request, saved, result } = input;
  const omitted = mode === 'omitted-before-pause';
  const quiet = mode === 'quiet-closed-before-pause';
  const full = quiet || mode === 'verbatim' || mode === 'minimum-overflow';
  const body = postText(request);
  expect(body.priorDialogueSummary).toBe(
    full || omitted ? undefined : summaryText,
  );
  expect(body.priorDialogueOmitted).toBe(omitted || quiet);
  if (omitted) {
    expect(body.priorDialogue.length).toBeLessThan(20);
    expect(
      body.priorDialogue
        .slice(-4)
        .map((turn: { answer: string }) => turn.answer),
    ).toEqual(
      [17, 18, 19, 20].map(n =>
        expect.stringMatching(`^Synthetic answer turn-${n} word`),
      ),
    );
  } else {
    expect(body.priorDialogue).toHaveLength(quiet ? 19 : full ? 20 : 4);
  }
  if (quiet) {
    expect(
      body.priorDialogue.map((turn: { answer: string }) => turn.answer),
    ).toEqual(
      Array.from({ length: 19 }, (_, i) =>
        expect.stringMatching(`^Synthetic answer turn-${i + 1} word`),
      ),
    );
  }
  expect(saved?.historicalDialogueParents).toHaveLength(
    omitted || quiet ? body.priorDialogue.length : 20,
  );
  expect(JSON.stringify(saved)).not.toContain(summaryText);
  const notice = t('ragConversation.conversation.priorDialogueOmitted');
  await expect(result).resolves.toMatchObject({
    outcome: {
      answer: omitted
        ? expect.stringContaining(notice)
        : expect.not.stringContaining(notice),
    },
  });
}
