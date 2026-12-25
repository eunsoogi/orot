import '../testSupport/remoteConversationKeychain';
import {
  answersBefore,
  places,
  shownAnswers,
  storedRows,
  turnText,
  type ClosingReason,
} from '../../../storage/testSupport/closedAnswers';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  selectableModels,
  turnsIn,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';

const isSummaryRequest = (body: string) =>
  body.includes('You condense the earlier');
/** Private Cloud Compute gets the latest turns and no stored summary. */
const withSummary = selectableModels.filter(model => model !== 'pcc');
const later = [1, 2, 3, 4, 5].map(n => `later${n}`);

/** A conversation that is too long to send in full: the older turns go out as
 * one stored summary. */
async function longConversation(reason: ClosingReason, model: SelectableModel) {
  const f = await answersBefore(reason, 'near', {
    padding: model === 'apple' ? 700 : 20_000,
    later: later.length,
  });
  let summaries = 0;
  const { bodies, restore } = await selectSyntheticModel(model, body =>
    isSummaryRequest(body)
      ? `SUMMARY-${++summaries}-TEXT ${turnsIn(body, places).join(' ')}`
      : conversationAnswer,
  );
  const { sendRagMessage } = conversationServices(f);
  return {
    ...f,
    async send() {
      const from = bodies.length;
      await sendRagMessage('고마워요.', [], new AbortController().signal, {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: { id: 'selected', version: 0 },
      });
      return bodies.slice(from);
    },
    async stored() {
      const { rows } = await f.db.execute(
        'SELECT * FROM conversation_prompt_checkpoints',
      );
      return rows.map(row => ({
        row: JSON.stringify(row),
        payload: String(row.payload),
        covers: (JSON.parse(String(row.covered_json)) as { id: string }[]).map(
          ({ id }) => id,
        ),
      }));
    },
    end() {
      restore();
      jest.restoreAllMocks();
      f.close();
    },
  };
}

test.each(withSummary)(
  '%s: the stored summary holds no original question or answer',
  async model => {
    const f = await longConversation('research missing', model);
    try {
      await f.send();
      const { rows } = await f.db.execute(
        'SELECT * FROM conversation_prompt_checkpoints',
      );
      expect(rows).toHaveLength(1);
      const { covered_json, payload, ...rest } = rows[0]!;
      // The text that the model wrote is the only text in the row.
      expect(payload).toBe('SUMMARY-1-TEXT far near own');
      const covered = JSON.parse(String(covered_json)) as object[];
      expect(covered.length).toBeGreaterThanOrEqual(places.length);
      for (const turn of covered)
        expect(Object.keys(turn)).toEqual(['id', 'createdAt', 'digest']);
      expect(Object.keys(rest).sort()).toEqual([
        'covered_count',
        'created_at',
        'cutoff_created_at',
        'cutoff_id',
        'payload_kind',
        'route_key',
        'session_id',
        'session_version',
      ]);
      const all = [...places, ...later];
      expect(turnsIn(JSON.stringify(rows), all)).toEqual([]);
    } finally {
      f.end();
    }
  },
);

test.each(
  withSummary.flatMap(model =>
    (
      [
        'earlier answer invalid',
        'summary tombstone',
        'research missing',
        'built on an answer of a hidden conversation',
        'cited record edited',
        'cited summary deleted',
        'cited summary deleted, no receipt',
      ] as const
    ).map(reason => [model, reason] as const),
  ),
)('%s: a stored summary of a turn that is now closed: %s', async (...args) => {
  const f = await longConversation(args[1], args[0]);
  try {
    const first = await f.send();
    expect(turnsIn(first.find(isSummaryRequest)!, places)).toEqual(places);
    expect(await f.stored()).toMatchObject([
      { covers: expect.arrayContaining([...places]) },
    ]);
    await f.closeNow();
    const kept = await f.stored();
    const rows = await storedRows(f.db);
    // Opening the conversation again and returning to it writes nothing.
    const shown = await shownAnswers(f);
    expect(await shownAnswers(f)).toEqual(shown);
    expect(await f.stored()).toEqual(kept);

    const bodies = await f.send();
    const sent = bodies.join();
    expect(sent).not.toContain('SUMMARY-1-TEXT');
    expect(turnsIn(sent, places)).toEqual(['far']);
    expect(bodies.at(-1)).toMatch(/priorDialogueOmitted\\*":true/u);
    // Dropped, or written again from open turns only.
    for (const { row, covers } of await f.stored()) {
      expect(row).not.toContain('SUMMARY-1-TEXT');
      expect(turnsIn(row, places)).not.toContain('near');
      expect(turnsIn(row, places)).not.toContain('own');
      expect(covers).not.toContain('near');
      expect(covers).not.toContain('own');
    }
    expect(await storedRows(f.db)).toBe(rows);
    expect(await shownAnswers(f)).toEqual(shown);
  } finally {
    f.end();
  }
});

test.each(withSummary)(
  '%s: a stored summary of open turns stays when a later turn closes',
  async model => {
    const f = await longConversation('research missing', model);
    try {
      await f.send();
      const before = await f.stored();
      expect(before).toHaveLength(1);
      expect(before[0]!.covers).not.toContain('later5');
      // The last turn is outside the summary. The four turns before it are the
      // latest ones now, so take one more to keep the summary usable.
      await f.save('later6', {
        createdAt: '2026-10-05T00:09:00.000Z',
        ...turnText('later6'),
      });
      await f.save('later7', {
        createdAt: '2026-10-05T00:10:00.000Z',
        ...turnText('later7'),
      });
      await f.db.execute(
        "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('later7', 'generated_research', 'research-77')",
      );
      const sent = (await f.send()).join();
      expect(sent).toContain(before[0]!.payload);
      expect(turnsIn(sent, ['later6', 'later7'])).toEqual(['later6']);
      expect(await f.stored()).toEqual(before);
    } finally {
      f.end();
    }
  },
);
