import {
  withMigratedDatabase,
  withReopenableDatabase,
} from '../../../../test-support/withMigratedDatabase';
import * as protection from '../../../encounterReview/localEncounterProtection';
import { localFileCitationFor } from '../../../ragConversation/ephemeralLocalFileCitations';
import {
  fileAnswer as answer,
  fileClaim as claim,
  fileQuestion as question,
  fileSecrets as secrets,
  launchFileConversation as launch,
  storedRows,
  visibleRows as visible,
  type FileConversation,
} from '../testSupport/savedFileConversationFixture';
import { syntheticFiles } from '../testSupport/selectedFileTurnFixture';
import {
  fileReply,
  fileTurnModels,
} from '../testSupport/selectedFileTurnModels';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

const live = () => new AbortController().signal;
const cases = [
  ...pairRows(['pdf', 'txt'] as const, fileTurnModels),
  // Only this model receives the document itself.
  ['pdf', 'cloud taking documents'] as const,
];

test.each(cases)(
  'a %s question and its answer are shown again after the app is reopened: %s',
  (file, kind) =>
    withReopenableDatabase(async fixture => {
      const first = await launch(kind, fixture.database);
      await expect(first.ask(file)).resolves.toEqual({
        status: 'answer',
        text: answer,
      });
      const before = visible(first);
      expect(before).toEqual([
        { role: 'user', content: question },
        { role: 'assistant', content: answer },
      ]);
      expect(first.session().error).toBe('');
      const { title } = first.session();
      // While the conversation stays loaded, the source opens on the file's text.
      const opened = localFileCitationFor(first.shown().at(-1)!);
      await expect(opened?.open(live(), () => true)).resolves.toEqual(
        syntheticFiles[file].sections,
      );
      first.store.dispose();

      fixture.reopen();
      const next = await launch(kind, fixture.database);
      expect(visible(next)).toEqual(before);
      expect(title).toBe(question);
      const { name, mediaType } = syntheticFiles[file].receipt;
      const [asked, reply] = next.shown();
      expect(asked?.attachedFile).toEqual({ name, mediaType, cited: true });
      expect(localFileCitationFor(asked!)).toBeUndefined();
      const source = localFileCitationFor(reply!);
      expect(source).toMatchObject({ name, isPdf: file === 'pdf' });
      expect(source?.current()).toBe(true);
      // No sections is what the source sheet shows as "cannot be displayed".
      await expect(source?.open(live(), () => true)).resolves.toEqual([]);

      const stored = await storedRows(fixture.database);
      expect(stored).toContain(claim);
      expect(stored).toContain(name);
      for (const secret of secrets(file)) expect(stored).not.toContain(secret);
      const [saved] = await next.storage.listCompletionIdentities();
      expect(saved).toBeDefined();
      next.store.dispose();
    }),
);

test.each(fileTurnModels)(
  'an answer that leaves its citation out keeps the file as its source after reopening: %s',
  kind =>
    withReopenableDatabase(async fixture => {
      const first = await launch(kind, fixture.database, {
        reply: () => fileReply([], 'conversation'),
      });
      await expect(first.ask('pdf')).resolves.toMatchObject({
        status: 'answer',
      });
      const before = visible(first);
      expect(localFileCitationFor(first.shown().at(-1)!)).toBeDefined();
      first.store.dispose();
      fixture.reopen();
      const next = await launch(kind, fixture.database);
      expect(visible(next)).toEqual(before);
      const { name, mediaType } = syntheticFiles.pdf.receipt;
      const [asked, reply] = next.shown();
      expect(asked?.attachedFile).toEqual({ name, mediaType, cited: true });
      expect(localFileCitationFor(reply!)).toMatchObject({ name, isPdf: true });
      next.store.dispose();
    }),
);

test.each(fileTurnModels)(
  'deleting the conversation removes the question, answer and file name: %s',
  kind =>
    withMigratedDatabase(async ({ database }) => {
      const app = await launch(kind, database);
      await app.ask('pdf');
      const { name } = syntheticFiles.pdf.receipt;
      expect(await storedRows(database)).toContain(name);
      await app.store.remove(app.session().id);
      const handle = app.store.getSnapshot().deleted?.handle;
      if (!handle) throw new Error('The saved conversation was not hidden.');
      // The Undo window has passed.
      await app.storage.finalizeHiddenSession(handle.id, handle.version!);
      const stored = await storedRows(database);
      for (const text of [question, claim, name])
        expect(stored).not.toContain(text);
      app.store.dispose();
    }),
);

test('a failed save keeps the answer, and saving again stores it once', () =>
  withReopenableDatabase(async fixture => {
    const app = await launch('on-device', fixture.database);
    jest.spyOn(app.storage, 'append').mockImplementationOnce(async () => {
      throw new Error('Synthetic write failure.');
    });
    await expect(app.ask('txt')).resolves.toMatchObject({ status: 'answer' });
    expect(visible(app).at(-1)?.content).toBe(answer);
    expect(app.session().unsavedCount).toBe(1);
    expect(await storedRows(fixture.database)).not.toContain(claim);
    await app.store.retrySave(app.session().id);
    expect(app.session().unsavedCount).toBe(0);
    // The same row still opens the text it answered from.
    await expect(
      localFileCitationFor(app.shown().at(-1)!)?.open(live(), () => true),
    ).resolves.toEqual(syntheticFiles.txt.sections);
    app.store.dispose();
    fixture.reopen();
    const next = await launch('on-device', fixture.database);
    expect(visible(next)).toEqual([
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    next.store.dispose();
  }));

test('Stop after the answer was saved keeps the saved turn on screen', () =>
  withMigratedDatabase(async ({ database }) => {
    const app = await launch('on-device', database);
    const append = app.storage.append;
    jest
      .spyOn(app.storage, 'append')
      .mockImplementationOnce(async (...args) => {
        await append(...args);
        app.store.cancel(app.session().id);
      });
    await app.ask('txt');
    expect(app.storage.append).toHaveBeenCalledTimes(1);
    expect(visible(app)).toEqual([
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    expect(app.session()).toMatchObject({ busy: false, draft: '' });
    app.store.dispose();
  }));

test('a saved answer stays on screen when protected data closes right after the save', () =>
  withMigratedDatabase(async ({ database }) => {
    const app = await launch('on-device', database);
    let readable = true;
    jest
      .mocked(protection.bindLocalProtectedDataGeneration)
      .mockReturnValue(async (current = () => true) => readable && current());
    const append = app.storage.append;
    jest
      .spyOn(app.storage, 'append')
      .mockImplementationOnce(async (...args) => {
        await append(...args);
        readable = false;
      });
    await app.ask('txt');
    expect(readable).toBe(false);
    expect(await storedRows(database)).toContain(claim);
    expect(visible(app)).toEqual([
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    app.store.dispose();
  }));

test('Stop between the finished save and the shown answer keeps the saved turn', () =>
  withMigratedDatabase(async ({ database }) => {
    const stop = jest.fn(() => app.store.cancel(app.session().id));
    const app: FileConversation = await launch('on-device', database, {
      onOutcome: stop,
    });
    await app.ask('txt');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(await storedRows(database)).toContain(claim);
    expect(visible(app)).toEqual([
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    expect(app.session()).toMatchObject({ busy: false, draft: '' });
    app.store.dispose();
  }));
