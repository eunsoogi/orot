import { prospectiveDialogueCheckpoint } from '../prospectiveDialogueCheckpoint';
import { promptPrefixWitness } from '../../../storage/conversationPromptTurns';
import {
  publishPrefix,
  route,
  signal,
  withPromptSessionConnections,
} from '../../../storage/testSupport/promptCheckpointSessions';

const original = 'Synthetic summary of the covered prefix.';
const newer = 'Synthetic prospective summary.';

test.each([
  'commit',
  'competing checkpoint',
  'changed covered turn',
  'retired route',
  'cancellation',
] as const)(
  'prospective prefix remains private and respects the original row: %s',
  async mode => {
    await withPromptSessionConnections(
      async ({ storage, session, fixture }, other) => {
        const choice = {
          sessionId: session.id,
          version: session.version,
          routeKey: route,
        };
        const generation = (await storage.selectPromptRoute(choice, signal))!;
        expect(
          await publishPrefix(storage, session, 2, route, generation),
        ).toBe('published');
        const rows = (await storage.readEligiblePromptSession(
          session.id,
          session.version,
          signal,
        ))!;
        const receipt = await storage.readPromptCheckpoint(
          session.id,
          session.version,
          route,
          signal,
        );
        if (receipt.status !== 'current')
          throw new Error('Missing original fixture');
        const stage = prospectiveDialogueCheckpoint(storage, {
          covered: 2,
          summary: original,
        });
        const read = (
          target: Pick<typeof storage, 'readPromptCheckpoint'> = storage,
        ) =>
          target.readPromptCheckpoint(
            session.id,
            session.version,
            route,
            signal,
          );
        expect(await read(stage.storage)).toEqual(receipt);
        const prepare = (count: number, text: string) => ({
          input: {
            ...choice,
            prefix: promptPrefixWitness(rows, count),
            payloadKind: 'local_summary' as const,
            payload: text,
            createdAt: '2026-12-16T00:00:00.000Z',
          },
          plan: {
            generation,
            previous: receipt.storedRow,
            tail: rows
              .slice(count)
              .map(({ id, createdAt, digest }) => ({ id, createdAt, digest })),
          },
        });
        for (const count of [5, 8]) {
          const { input, plan } = prepare(count, newer);
          expect(
            await stage.storage.publishPromptCheckpoint(input, signal, plan),
          ).toBe('published');
          expect(await read(stage.storage)).toMatchObject({
            status: 'current',
            prefix: { count },
            payload: newer,
          });
          expect(await read(other.storage)).toEqual(receipt);
        }
        const abort = new AbortController();
        if (mode === 'competing checkpoint') {
          const { input, plan } = prepare(4, 'Competing summary.');
          expect(
            await other.storage.publishPromptCheckpoint(input, signal, plan),
          ).toBe('published');
        } else if (mode === 'changed covered turn') {
          await fixture.database.execute(
            "UPDATE conversation_artifacts SET result_json=json_set(result_json, '$.answer', 'Changed synthetic answer') WHERE id='turn-5'",
          );
        } else if (mode === 'retired route') {
          expect(
            await other.storage.selectPromptRoute(
              { ...choice, routeKey: 'replacement-route' },
              signal,
            ),
          ).toBeTruthy();
        } else if (mode === 'cancellation') abort.abort();
        const publication = await stage.commit(abort.signal);
        if (mode === 'commit') {
          expect(publication).toBe('published');
          expect(await read(other.storage)).toMatchObject({
            status: 'current',
            prefix: { count: 8 },
            payload: newer,
          });
        } else if (mode === 'competing checkpoint') {
          expect(publication).toBe('prefix_changed');
          expect(await read(other.storage)).toMatchObject({
            status: 'current',
            prefix: { count: 4 },
            payload: 'Competing summary.',
          });
        } else if (mode === 'retired route') {
          expect(publication).toBe('owner_changed');
          expect(await read(other.storage)).toMatchObject({ status: 'absent' });
        } else {
          expect(publication).toBe(
            mode === 'cancellation' ? 'cancelled' : 'prefix_changed',
          );
          expect(await read(other.storage)).toMatchObject({
            status: 'current',
            prefix: { count: 2 },
            payload: original,
          });
        }
      },
    );
  },
);
