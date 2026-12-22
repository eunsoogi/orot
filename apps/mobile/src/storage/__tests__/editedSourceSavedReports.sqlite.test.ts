import '../../../test-support/mocks/conversationExecution';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  possibilityOriginal,
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

type Change = Parameters<typeof withSavedReports>[0];
const conversations = ['typed', 'legacy', 'visit'];
const savedText = {
  typed: 'First',
  legacy: 'First',
  'standalone-possibility': 'Saved possibility text',
  'health-summary': '심박수 128 count/min 기록이 있어요.',
};
const quantity = { kind: 'quantity' as const, amount: 82, unit: 'bpm' };

beforeEach(() => {
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    end: () => {},
    isActive: async () => true,
  });
});

const edits: Record<string, Change> = {
  'a new value': f =>
    f.repository.put('health_observation', { ...f.inside, value: quantity }),
  'a new time': f =>
    f.repository.put('health_observation', {
      ...f.inside,
      effectiveAt: '2026-10-02T03:04:05.000Z',
    }),
  'a new origin': f =>
    f.repository.put('health_observation', {
      ...f.inside,
      provenance: { ...f.inside.provenance, origin: 'derived' },
    }),
  'an edit that is undone': async f => {
    await edits['a new origin']!(f);
    await f.repository.put('health_observation', f.inside);
  },
};

test.each(Object.entries(edits))(
  'every saved report keeps its own text and an open source link after %s',
  (_name, change) =>
    withSavedReports(change, async opened => {
      const current = await opened.repository.get(
        'health_observation',
        'inside',
      );
      for (const [id, text] of Object.entries(savedText))
        expect(await opened.records(id)).toContain(text);
      for (const id of conversations) {
        const row = await opened.conversation(id);
        expect(row).toMatchObject({ answer: savedAnswer });
        expect(row?.savedCitations).toHaveLength(1);
        expect(await opened.tapFirstSource(id)).toMatchObject({
          status: 'available',
          document: { records: [{ record: current }] },
        });
      }
      expect(await opened.overviewPossibility()).toBe('typed');
      expect(opened.unopened).not.toHaveBeenCalled();
      // Showing the text never reopens it to a model, a tool or a reuse read.
      for (const id of ['typed', 'visit'])
        expect(await opened.storage.read(id).catch(() => null)).toBeNull();
    }),
);

test('older markers stay closed', () =>
  withSavedReports(
    async f => {
      // An earlier build left this marker without recording why.
      await f.db.execute(
        "INSERT INTO conversation_invalid_summaries VALUES ('health-summary')",
      );
      await edits['a new value']!(f);
    },
    async opened => {
      expect(await opened.records('health-summary')).toBe(
        'listed as unavailable',
      );
    },
  ));

test('a later record and a newer report leave the older ones as saved', () =>
  withSavedReports(
    async f => {
      await f.repository.put('health_observation', {
        ...f.inside,
        id: 'later-record',
        effectiveAt: '2026-10-03T03:04:05.000Z',
      });
      await f.save('newer', {
        answer: savedAnswer.replace('First', 'Newer'),
        createdAt: '2026-10-06T00:00:00.000Z',
        entryIntent: 'possibilities',
        sources: [f.personal],
        citations: [f.personal.reference],
      });
    },
    async opened => {
      for (const id of ['typed', 'legacy']) {
        expect(await opened.records(id)).toContain('First');
        expect(await opened.records(id)).not.toContain('Newer');
      }
      expect(await opened.records('newer')).toContain('Newer');
    },
  ));

test('a removed source is reported as missing, and its reports are not rebuilt', () =>
  withSavedReports(
    async f => {
      await edits['a new origin']!(f);
      await f.repository.delete('health_observation', f.inside.id);
      // Adding the same ID again is a new record, not the cited one.
      await f.repository.put('health_observation', f.inside);
      await f.repository.delete('health_observation', f.inside.id);
    },
    async opened => {
      for (const id of ['typed', 'visit'])
        expect(await opened.conversation(id)).toBeNull();
      for (const id of ['typed', 'standalone-possibility', 'health-summary'])
        expect(await opened.records(id)).toBe('not listed');
      // Records tells an edit from a deletion; Conversation keeps the answer.
      expect(await opened.records('legacy')).toBe('no body');
      expect(await opened.tapFirstSource('legacy')).toEqual({
        status: 'missing',
      });
    },
  ));

test('deleting the report itself removes it after an edit kept it', () =>
  withSavedReports(edits['a new origin']!, async opened => {
    // The two statements that the report deletion service runs.
    await opened.database.execute(
      "DELETE FROM conversation_artifacts WHERE id = 'typed'",
    );
    await opened.database.execute(
      "DELETE FROM symptom_summary_runs WHERE id = 'health-summary'",
    );
    expect(await opened.conversation('typed')).toBeNull();
    expect(await opened.records('typed')).toBe('not listed');
    expect(await opened.records('health-summary')).toBe('not listed');
    expect(await opened.overviewPossibility()).toBe('legacy');
  }));

test('another owner reads neither the text nor the source', () =>
  withSavedReports(edits['a new origin']!, async opened => {
    opened.state.owner = false;
    await expect(opened.records('typed')).rejects.toThrow();
    const { rows } = await opened.database.execute(
      'SELECT COUNT(*) AS count FROM saved_report_source_edits',
    );
    expect(Number(rows[0]?.count)).toBeGreaterThan(0);
  }));

test('rewriting a report retires the receipt that kept the earlier text', () =>
  withSavedReports(edits['a new origin']!, async opened => {
    const receipts = async () =>
      (
        await opened.database.execute(
          "SELECT closed FROM saved_report_source_edits WHERE report_kind = 'generated_conversation' AND report_id = 'typed'",
        )
      ).rows.length;
    expect(await receipts()).toBe(1);
    await opened.database.execute(
      "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.answer', 'Another text') WHERE id = 'typed'",
    );
    expect(await receipts()).toBe(0);
    expect(possibilityOriginal.revision).toBeTruthy();
    expect(await opened.records('typed')).not.toContain('Another text');
  }));
