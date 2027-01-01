import '../../../test-support/mocks/conversationExecution';
import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  aliasProtectedReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { subscribeSavedBookmarkVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import { selectedPossibilityBookmark } from '../selectedPossibilityBookmark';
import { fixture } from '../testSupport/standalonePossibilityBookmarkFixture';

test('a throwing postcommit observer cannot suppress the exact committed bookmark receipt', async () => {
  const { f, original, database } = await fixture(':memory:', true);
  const storage = createConversationArtifactStorage(database);
  const event = jest.fn();
  const stop = subscribeSavedBookmarkVisibility(database, () => true, event);
  const revision = fingerprint(original);
  const onNewCommit = jest.fn(() => {
    throw new Error('Synthetic announcement failure');
  });
  try {
    const result = await storage
      .bookmarkDiseasePossibilities({
        id: original.id,
        revision,
        current: () => true,
        onNewCommit,
      })
      .catch(error => error);
    expect(await storage.listSavedGeneratedReportReferences()).toHaveLength(1);
    expect(onNewCommit).toHaveBeenCalledTimes(1);
    expect(event).toHaveBeenCalledTimes(1);
    expect(event).toHaveBeenCalledWith({
      stored: { kind: 'disease_possibilities', id: original.id, revision },
    });
    expect(result).toBe(true);
    expect(
      await storage.bookmarkDiseasePossibilities({
        id: original.id,
        revision,
        current: () => true,
        onNewCommit,
      }),
    ).toBe(true);
    expect(onNewCommit).toHaveBeenCalledTimes(1);
    expect(event).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    f.close();
  }
});

test.each([true, false])(
  'a selected native-owned receipt cannot read a held physical INSERT: committed %s',
  async commit => {
    const { f, original } = await fixture(':memory:');
    let inserted!: () => void;
    let attempted!: () => void;
    let release!: () => void;
    const insertedSignal = new Promise<void>(resolve => {
      inserted = resolve;
    });
    const attemptedSignal = new Promise<void>(resolve => {
      attempted = resolve;
    });
    const hold = new Promise<void>(resolve => {
      release = resolve;
    });
    const physical = f.db.execute.bind(f.db);
    const rawRead = jest.spyOn(f.db, 'execute');
    const run = f.db.transaction.bind(f.db);
    const transaction = jest
      .spyOn(f.db, 'transaction')
      .mockImplementation(work =>
        run(tx =>
          work({
            ...tx,
            async execute(query, values) {
              const result = await tx.execute(query, values);
              if (
                query.includes('INSERT INTO saved_disease_possibility_refs')
              ) {
                inserted();
                await hold;
                if (!commit)
                  throw new Error('Synthetic rollback before receipt');
              }
              return result;
            },
          }),
        ),
      );
    const native = settledTestConnection(f.db);
    const database = guardedNativeDatabase(native, undefined, (work, observe) =>
      native.transactionWithSettlement!(work, observe),
    );
    const readPort: SqlDatabase = {
      execute(query, values) {
        if (query.includes('saved_disease_possibility_refs')) attempted();
        return database.execute(query, values);
      },
      transaction: work => database.transaction(work),
    };
    aliasProtectedReadEpoch(database, readPort);
    const signal = new AbortController();
    const revision = fingerprint(original);
    const storage = createConversationArtifactStorage(database);
    const onNewCommit = jest.fn();
    const event = jest.fn();
    const stop = subscribeSavedBookmarkVisibility(database, () => true, event);
    try {
      const write = storage
        .bookmarkDiseasePossibilities({
          id: original.id,
          revision,
          current: () => true,
          onNewCommit,
        })
        .catch(error => error);
      await insertedSignal;
      expect(
        (await physical('SELECT * FROM saved_disease_possibility_refs')).rows,
      ).toHaveLength(1);
      rawRead.mockClear();
      const opening = selectedPossibilityBookmark(
        readPort,
        original.id,
        { revision, sourceChanged: false },
        signal.signal,
        () => true,
      );
      await attemptedSignal;
      expect(
        rawRead.mock.calls.filter(([query]) =>
          query.includes('saved_disease_possibility_refs'),
        ),
      ).toHaveLength(0);
      expect(event).not.toHaveBeenCalled();
      expect(onNewCommit).not.toHaveBeenCalled();
      release();
      const outcome = await write;
      const selected = await opening;
      expect(selected?.bookmarkStored?.getSnapshot()).toBe(commit);
      expect(await storage.listSavedGeneratedReportReferences()).toHaveLength(
        commit ? 1 : 0,
      );
      expect(onNewCommit).toHaveBeenCalledTimes(commit ? 1 : 0);
      expect(event).toHaveBeenCalledTimes(commit ? 1 : 0);
      if (commit) expect(outcome).toBe(true);
      else
        expect(outcome).toEqual(new Error('Synthetic rollback before receipt'));
    } finally {
      release();
      signal.abort();
      stop();
      transaction.mockRestore();
      rawRead.mockRestore();
      f.close();
    }
  },
);
