import type { SqlDatabase } from '@orot/storage';
import {
  withMigratedDatabase,
  withReopenableDatabase,
} from '../../../../test-support/withMigratedDatabase';
import { selectedFilePermissions } from '../../../agent/execution/selectedFileConsentScope';
import {
  fileClaim as claim,
  fileQuestion as question,
  fileSecrets as secrets,
  launchFileConversation as launch,
  storedRows,
  type FileConversation as Launch,
} from '../testSupport/savedFileConversationFixture';
import { syntheticFiles } from '../testSupport/selectedFileTurnFixture';
import {
  fileReply,
  fileTurnModels,
  readOtherRecords,
  tooLong,
  type FileTurnModel,
} from '../testSupport/selectedFileTurnModels';

afterEach(() => jest.restoreAllMocks());

/** An ordinary answer that needs no record. */
const typedReply = JSON.stringify({
  type: 'result',
  value: { answerKind: 'conversation', answer: claim, a2uiFrames: [] },
  citations: [],
});

/** Which existing checks one later question passes, and what it sends. */
async function laterQuestion(
  kind: FileTurnModel,
  database: SqlDatabase,
  earlier: (app: Launch) => Promise<unknown>,
  first: string,
) {
  const checks: unknown[] = [];
  let allowed = true;
  let reply = first;
  const app = await launch(kind, database, {
    reply: () => reply,
    authorize: async request => {
      checks.push([request.consentScope, request.recipient]);
      return allowed ? 'authorized' : 'renewal_required';
    },
  });
  await earlier(app);
  checks.length = 0;
  reply = typedReply;
  const ask = async (text: string) => {
    const sent = app.requests.length;
    await app.store.sendPrompt(app.session().id, text, app.service);
    return app.requests.slice(sent).join('\n');
  };
  const refuse = () => {
    allowed = false;
  };
  return { app, ask, checks, refuse };
}

test.each(fileTurnModels)(
  'a later question carries the saved question and answer like a typed turn, never the file: %s',
  async kind => {
    const checksOf = (
      earlier: (app: Launch) => Promise<unknown>,
      first: string,
      verify: (body: string) => void,
    ) =>
      withMigratedDatabase(async ({ database }) => {
        const { app, ask, checks, refuse } = await laterQuestion(
          kind,
          database,
          earlier,
          first,
        );
        const body = await ask('What about tomorrow?');
        verify(body);
        const passed = [...checks];
        const native = [
          app.native.consumeVerifiedOriginal.mock.calls.length,
          app.native.consumeVerifiedLocalText.mock.calls.length,
        ];
        refuse();
        if (kind !== 'on-device') expect(await ask('And later?')).toBe('');
        expect([
          app.native.consumeVerifiedOriginal.mock.calls.length,
          app.native.consumeVerifiedLocalText.mock.calls.length,
        ]).toEqual(native);
        app.store.dispose();
        return passed;
      });
    const file = await checksOf(
      app => app.ask('txt'),
      fileReply(),
      body => {
        expect(body).toContain(question);
        expect(body).toContain(claim);
        expect(body).not.toContain(syntheticFiles.txt.receipt.name);
        expect(body).not.toContain('"type":"document"');
        expect(body).not.toContain(
          'For facts from the source attached to this turn',
        );
        for (const secret of secrets('txt')) expect(body).not.toContain(secret);
      },
    );
    const typed = await checksOf(
      app => app.store.sendPrompt(app.session().id, question, app.service),
      typedReply,
      body => {
        expect(body).toContain(question);
        expect(body).toContain(claim);
      },
    );
    expect(file).toEqual(typed);
  },
);

test.each(fileTurnModels)(
  'after the app is reopened, a later question still carries only the saved text: %s',
  kind =>
    withReopenableDatabase(async fixture => {
      const first = await launch(kind, fixture.database);
      await first.ask('pdf');
      first.store.dispose();
      fixture.reopen();
      const next = await launch(kind, fixture.database, {
        reply: () => typedReply,
      });
      await next.store.sendPrompt(
        next.session().id,
        'What about tomorrow?',
        next.service,
      );
      const body = next.requests.join('\n');
      expect(body).toContain(claim);
      expect(body).not.toContain(syntheticFiles.pdf.receipt.name);
      for (const secret of secrets('pdf')) expect(body).not.toContain(secret);
      next.store.dispose();
    }),
);

test.each(fileTurnModels)(
  'nothing is stored while a file question is still running: %s',
  kind =>
    withMigratedDatabase(async ({ database }) => {
      const app = await launch(kind, database);
      const { append } = app.storage;
      const startRequest = jest.spyOn(app.storage, 'startRequest');
      const requestsBeforeSave: number[] = [];
      jest.spyOn(app.storage, 'append').mockImplementation((...args) => {
        requestsBeforeSave.push(app.requests.length);
        return append(...args);
      });
      await expect(app.ask('txt')).resolves.toMatchObject({
        status: 'answer',
      });
      // One save, after the last model request, and no resumable request before.
      expect(requestsBeforeSave).toEqual([app.requests.length]);
      expect(startRequest).not.toHaveBeenCalled();
      expect(await storedRows(database)).toContain(question);
      app.store.dispose();
    }),
);

test.each(
  fileTurnModels.flatMap(kind =>
    (['failed', 'stopped', 'refused', 'unreadable'] as const).map(
      end => [end, kind] as const,
    ),
  ),
)('a %s file question leaves no row to show or retry: %s', (end, kind) =>
  withMigratedDatabase(async ({ database }) => {
    const app: Launch = await launch(kind, database, {
      reply: () => (end === 'failed' ? tooLong : fileReply()),
      onRequest: () => {
        if (end === 'stopped') app.store.cancel(app.session().id);
      },
    });
    const empty = await storedRows(database);
    if (end === 'refused') app.setPermissions([]);
    const result = await app.ask(
      'pdf',
      question,
      end === 'unreadable' ? 'none' : undefined,
    );
    // Only these two depend on what the adapter declares, not on storage.
    const answers =
      (end === 'refused' && kind === 'on-device') ||
      (end === 'unreadable' && kind === 'cloud taking documents');
    expect(result.status === 'answer').toBe(answers);
    if (!answers) {
      expect(await storedRows(database)).toBe(empty);
      expect(app.session().unsavedCount ?? 0).toBe(0);
      expect(app.session().draft).toBe(question);
    }
    app.store.dispose();
  }),
);

test('withdrawing consent between two requests saves nothing', () =>
  withMigratedDatabase(async ({ database }) => {
    const app: Launch = await launch('cloud without documents', database, {
      reply: index => (index === 0 ? readOtherRecords : fileReply()),
      onRequest: () => app.setPermissions([]),
    });
    app.setPermissions([selectedFilePermissions.extracted_text]);
    const empty = await storedRows(database);
    await expect(app.ask('txt')).resolves.toEqual({ status: 'unavailable' });
    expect(await storedRows(database)).toBe(empty);
    app.store.dispose();
  }));
