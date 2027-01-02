// A lost authority or a failed closure must never turn an unknown search into a report.
import '../../../../test-support/mocks/memoryDatabase';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { memoryRecord } from '../testSupport/featureServiceFixtures';
import * as externalOwner from '../../../conversationTools/conversationExternalEvidence';
import {
  citedWebSearch,
  failLaterWebSearch,
} from '../testSupport/laterWebSearch';
import {
  possibilityServiceFixture,
  type PossibilityApp,
} from '../testSupport/possibilityServiceFixture';

const unknown = () => new Error('synthetic unknown dispatch');

test.each([
  'stop',
  'consent withdrawal',
  'changed account',
  'record edit',
  'record delete',
  'conversation delete',
  'journal write refused',
] as const)('pending search authority after %s', mode =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const app = world.app();
    failLaterWebSearch(app);
    const memory = new SqlCipherAgentMemoryStorage(database);
    let consentCurrent = true;
    let recipientCurrent = true;
    app.dependencies.consent.isAuthorizationCurrent = () =>
      consentCurrent && recipientCurrent;
    app.search
      .mockResolvedValueOnce(citedWebSearch())
      .mockImplementationOnce(async () => {
        // The original dispatched operation is already owned and pending.
        const row = await database.execute(
          "SELECT status FROM conversation_operation_journal WHERE operation_id LIKE '%:search' AND status='pending'",
        );
        expect(row.rows).toEqual([{ status: 'pending' }]);
        if (mode === 'stop') app.controller.abort();
        if (mode === 'consent withdrawal') consentCurrent = false;
        if (mode === 'changed account') recipientCurrent = false;
        if (mode === 'record edit')
          await memory.append({
            ...memoryRecord(1),
            text: 'Synthetic changed record',
          });
        if (mode === 'record delete')
          await memory.tombstone(memoryRecord(1).id);
        if (mode === 'conversation delete')
          await world.artifacts.deleteSession('session');
        if (mode === 'journal write refused')
          await database.execute(`CREATE TRIGGER synthetic_refuse_unknown BEFORE UPDATE OF status ON conversation_operation_journal
          WHEN NEW.status='closed_unknown' BEGIN SELECT RAISE(ABORT,'synthetic closure failure'); END`);
        throw unknown();
      });
    const result = await app.send();
    expect(app.search).toHaveBeenCalledTimes(2);
    // The search was already in flight and the turn still owns what it read.
    // An ordinary record change is not a withdrawal of dispatch authority.
    const continues = mode === 'record edit' || mode === 'record delete';
    if (continues) {
      expect(result.status).toBe('answer');
      expect(app.saves).toEqual(['saved']);
      // Changed-source answers remain available in the person's archive
      // even when the model-use read quarantines their dependencies.
      const [shown] = await world.artifacts.readSessionPresentationMany(
        'session',
        0,
        ['request'],
      );
      expect(shown?.answer).toEqual(expect.any(String));
      if (mode === 'record delete') expect(await world.reopened()).toBeFalsy();
    } else {
      expect(result.status).not.toBe('answer');
      expect(app.saves).toEqual([]);
      expect(await world.reopened()).toBeFalsy();
    }
    // Terminal requests never close as an optional gap. Finished answers
    // erase the private working journal after the closed search is used.
    expect(
      (
        await database.execute(
          "SELECT status FROM conversation_operation_journal WHERE status='closed_unknown'",
        )
      ).rows,
    ).toEqual([]);
  }),
);

test('synchronous ambiguous pre-dispatch error is never an unknown result', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const app = world.app();
    app.search.mockImplementation(() => {
      throw unknown();
    });
    expect((await app.send()).status).not.toBe('answer');
    expect(app.search).toHaveBeenCalledTimes(1);
    expect(app.saves).toEqual([]);
  }));

test('an unknown first search without remaining evidence never saves an answer', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database, { records: [] });
    await world.start();
    const app: PossibilityApp = world.app();
    app.search.mockRejectedValue(unknown());
    expect((await app.send()).status).not.toBe('answer');
    expect(app.saves).toEqual([]);
    expect(await world.reopened()).toBeFalsy();
  }));

test('public-search-only consent revoked during actual closure SQL prevents publication and rolls back the marker', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const app = world.app();
    let webCurrent = true;
    let mutated = false;
    app.dependencies.consent.isAuthorizationCurrent = (
      request?: import('@orot/agent-runtime').OutboundProcessingRequest,
    ) => request?.consentScope?.purpose !== 'public_web_search' || webCurrent;
    app.search.mockRejectedValue(unknown());
    const original = database.transaction.bind(database);
    const spy = jest.spyOn(database, 'transaction').mockImplementation(task =>
      original(sql =>
        task({
          ...sql,
          execute: async (query, parameters) => {
            const result = await sql.execute(query, parameters);
            if (
              query.includes(
                'UPDATE conversation_operation_journal SET status = ?, result = ?',
              ) &&
              parameters?.[0] === 'closed_unknown'
            ) {
              webCurrent = false;
              mutated = true;
            }
            return result;
          },
        }),
      ),
    );
    try {
      expect((await app.send()).status).not.toBe('answer');
      expect(mutated).toBe(true);
      expect(app.search).toHaveBeenCalledTimes(1);
      expect(app.saves).toEqual([]);
      expect(await world.reopened()).toBeFalsy();
      expect(
        (
          await database.execute(
            "SELECT status FROM conversation_operation_journal WHERE status='closed_unknown'",
          )
        ).rows,
      ).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  }));

test.each(['false', 'throw'] as const)(
  'recovered owner %s does not close the journal or invoke the outbound provider',
  mode =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database);
      await world.start();
      const app = world.app();
      const original = externalOwner.conversationExternalEvidence;
      const owner = jest.fn(async () => {
        if (mode === 'throw') throw unknown();
        return false;
      });
      const spy = jest
        .spyOn(externalOwner, 'conversationExternalEvidence')
        .mockImplementation(input => original({ ...input, owner }));
      try {
        expect((await app.send()).status).not.toBe('answer');
        expect(owner).toHaveBeenCalled();
        expect(app.search).not.toHaveBeenCalled();
        expect(app.saves).toEqual([]);
        expect(await world.reopened()).toBeFalsy();
        expect(
          (
            await database.execute(
              "SELECT status FROM conversation_operation_journal WHERE status='closed_unknown'",
            )
          ).rows,
        ).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    }),
);
