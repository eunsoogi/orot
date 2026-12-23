import { localFileCitationFor } from '../../../ragConversation/ephemeralLocalFileCitations';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import {
  fileTurnText,
  selectedFileTurn,
  syntheticFiles,
  type SyntheticFile,
} from '../testSupport/selectedFileTurnFixture';
import {
  fileReply,
  fileTurnModels,
  readOtherRecords,
  tooLong,
  type FileTurnModel,
} from '../testSupport/selectedFileTurnModels';
import { featureToolLists } from '../testSupport/featureToolLists';
import { withRecordings } from '../testSupport/selectedRecordingSqliteFixture';

afterEach(() => jest.restoreAllMocks());

const live = () => new AbortController().signal;
const cases = (['pdf', 'txt'] as const).flatMap(file =>
  fileTurnModels.map(model => [file, model] as const),
);
/** How often one request carries the original, in the vendor's own field. */
const originals = (body: string, file: SyntheticFile) =>
  body.split(
    file === 'pdf' ? syntheticFiles.pdf.base64 : '"media_type":"text/plain"',
  ).length - 1;

test.each(['pdf', 'txt'] as const)(
  'the same %s gets the same steps, tools and source from every model',
  file =>
    withRecordings(async data => {
      const seen = [];
      for (const kind of fileTurnModels) {
        const turn = selectedFileTurn(kind, data);
        turn.allow();
        const result = await turn.ask(file);
        const citation = localFileCitationFor(turn.lastRow()!);
        seen.push({
          result,
          requests: turn.requests.length,
          tools: turn.toolNames,
          consumed: turn.onConsumed.mock.calls.length,
          isPdf: citation?.isPdf,
          source: await citation?.open(live(), () => true),
        });
        turn.store.dispose();
      }
      expect(seen[0]).toMatchObject({
        result: { status: 'answer' },
        consumed: 1,
        isPdf: file === 'pdf',
        source: syntheticFiles[file].sections,
      });
      expect(seen[0]!.requests).toBeGreaterThan(0);
      // The list of every other feature, not a list of this turn's own.
      expect(seen[0]!.tools[0]).toEqual(
        [...(await featureToolLists['typed Conversation']!())].sort(),
      );
      expect(seen[1]).toEqual(seen[0]);
      expect(seen[2]).toEqual(seen[0]);
    }),
);

test.each(cases)(
  'a %s reaches a model as its declared input only: %s',
  (file, kind) =>
    withRecordings(async data => {
      const turn = selectedFileTurn(kind, data);
      turn.allow();
      await turn.ask(file);
      const original = kind === 'cloud taking documents';
      expect(turn.requests.length).toBeGreaterThan(0);
      for (const body of turn.requests) {
        expect(body).toContain('How many items are in the note?');
        expect(body).not.toContain(syntheticFiles[file].receipt.id);
        expect(body).not.toContain('cache_control');
        expect(originals(body, file)).toBe(original ? 1 : 0);
        // A TXT original is its own text; nothing extracted is added to it.
        expect(body.split(fileTurnText)).toHaveLength(
          original && file === 'pdf' ? 1 : 2,
        );
        if (!original) expect(body).not.toContain(syntheticFiles[file].base64);
      }
      expect(
        turn.native[
          original ? 'consumeVerifiedLocalText' : 'consumeVerifiedOriginal'
        ],
      ).not.toHaveBeenCalled();
      turn.store.dispose();
    }),
);

test.each(cases)(
  'every request that answers one question about a %s carries it at most once: %s',
  (file, kind) =>
    withRecordings(async data => {
      const turn = selectedFileTurn(kind, data, {
        reply: index => (index === 0 ? readOtherRecords : fileReply()),
      });
      turn.allow();
      await expect(turn.ask(file)).resolves.toMatchObject({ status: 'answer' });
      expect(turn.requests).toHaveLength(2);
      expect(turn.requests[1]).toContain('outside_consent');
      const original = kind === 'cloud taking documents';
      expect(turn.requests.map(body => originals(body, file))).toEqual(
        original ? [1, 1] : [0, 0],
      );
      expect(localFileCitationFor(turn.lastRow()!)).toBeDefined();
      turn.store.dispose();
    }),
);

test.each(fileTurnModels)(
  'an unknown evidence ID never shows a file source: %s',
  kind =>
    withRecordings(async data => {
      const turn = selectedFileTurn(kind, data, {
        reply: () => fileReply(['e999']),
      });
      turn.allow();
      await turn.ask('pdf');
      const row = turn.lastRow();
      expect(row && localFileCitationFor(row)).toBeUndefined();
      turn.store.dispose();
    }),
);

test.each(fileTurnModels)(
  'a later question carries neither the file nor its text: %s',
  kind =>
    withRecordings(async data => {
      const turn = selectedFileTurn(kind, data);
      turn.allow();
      await turn.ask('txt');
      const first = turn.requests.length;
      turn.store.setDraft(turn.id, 'What about tomorrow?');
      const later = jest.fn(turn.service);
      await turn.store.send(turn.id, later);
      expect(later).toHaveBeenCalledTimes(1);
      const next = JSON.stringify([
        later.mock.calls[0]!.slice(0, 2),
        turn.requests.slice(first),
      ]);
      expect(turn.requests.length).toBeGreaterThan(first);
      expect(next).not.toContain(fileTurnText);
      expect(next).not.toContain(syntheticFiles.txt.base64);
      expect(next).not.toContain('"type":"document"');
      expect(next).not.toContain('How many items are in the note?');
      turn.store.dispose();
    }),
);

test('a file with no readable text still answers from the original and says so in its source', () =>
  withRecordings(async data => {
    const turn = selectedFileTurn('cloud taking documents', data);
    turn.allow();
    await expect(turn.ask('pdf', 'Read it.', 'none')).resolves.toMatchObject({
      status: 'answer',
    });
    const citation = localFileCitationFor(turn.lastRow()!);
    expect(citation?.isPdf).toBe(true);
    await expect(citation?.open(live(), () => true)).resolves.toEqual([]);
    turn.store.dispose();
  }));

test('every model that needs extracted text reports an unreadable file the same way', () =>
  withRecordings(async data => {
    const kinds: FileTurnModel[] = ['on-device', 'cloud without documents'];
    for (const kind of kinds) {
      const turn = selectedFileTurn(kind, data);
      turn.allow();
      await expect(turn.ask('pdf', 'Read it.', 'none')).resolves.toEqual({
        status: 'unreadable',
      });
      expect(turn.requests).toEqual([]);
      turn.store.dispose();
    }
  }));

test('the declared document input decides what is sent, not where the model runs', () =>
  withRecordings(async data => {
    const turn = selectedFileTurn('cloud taking documents', data, {
      remoteProcessing: false,
    });
    await expect(turn.ask('pdf')).resolves.toMatchObject({ status: 'answer' });
    for (const body of turn.requests) expect(originals(body, 'pdf')).toBe(1);
    turn.store.dispose();
  }));

test('a rejected file question restores the draft and keeps each provider failure category', () =>
  withRecordings(async data => {
    const seen = [];
    for (const kind of fileTurnModels) {
      const turn = selectedFileTurn(kind, data, {
        contextWindowTokens: 4096,
        reply: () => tooLong,
      });
      turn.allow();
      const result = await turn.ask('txt');
      const { draft } = turn.store.getSnapshot().sessions[0]!;
      seen.push({ result, draft, requests: turn.requests.length });
      turn.store.dispose();
    }
    expect(seen[0]).toMatchObject({
      result: { status: 'failure', kind: 'provider_context_limit' },
      draft: 'How many items are in the note?',
    });
    // Anthropic's stock adapter reports this synthetic HTTP invalid_request
    // as configuration, not context_limit. Do not hide that distinction as
    // a file acquisition failure just to make the provider result identical.
    expect(seen[1]).toEqual({
      ...seen[0],
      result: { status: 'failure', kind: 'provider_configuration' },
    });
    expect(seen[2]).toEqual(seen[0]);
  }));

test.each(cases)('stores nothing of a %s question: %s', (file, kind) =>
  withRecordings(async (data, _correct, storage, database) => {
    const turn = selectedFileTurn(kind, data, {
      retention: createConversationSessionRetention({
        openStorage: async () => storage,
        createId: () => 'synthetic-session',
        now: () => '2035-01-01T00:00:00.000Z',
      }),
    });
    turn.allow();
    await expect(turn.ask(file)).resolves.toMatchObject({ status: 'answer' });
    const tables = await database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const saved = [];
    for (const { name } of tables.rows)
      saved.push((await database.execute(`SELECT * FROM "${name}"`)).rows);
    const text = JSON.stringify(saved);
    expect(text).toContain('Synthetic transcript');
    for (const secret of [
      fileTurnText,
      syntheticFiles[file].base64,
      syntheticFiles[file].receipt.id,
      'How many items are in the note?',
      'The note lists 37 items.',
    ])
      expect(text).not.toContain(secret);
    turn.store.dispose();
  }),
);
