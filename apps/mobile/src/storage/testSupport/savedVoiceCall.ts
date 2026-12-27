import { partsOf } from '../../aiFeatures/integration/testSupport/callOverAnswers';
import {
  captionsOf,
  spoken,
} from '../../aiFeatures/integration/testSupport/savedCallFixture';
import { readClosedToModelUse } from '../closedToModelUse';
import type { Fixture, Reason } from './closingReasons';
import { setup } from './conversationHistoryDisplayFixture';

/** One saved call of two exchanges, written through the production storage
 * without a Live call. Synthetic data. */
type Source = Awaited<ReturnType<NonNullable<Reason['source']>>>;
const callId = 'live-100-1';
export const marker = `voice-end:${callId}`;
export const short = [
  ['user', 'U1'],
  ['assistant', 'A1'],
  ['user', 'U2'],
  ['assistant', 'A2'],
] as const;
export const { signal } = new AbortController();

export const deliver = (
  f: Fixture,
  sources: readonly Source[],
  fromOrder = 4,
) =>
  f.storage.recordVoiceDelivery({
    markerId: marker,
    key: `challenge-${fromOrder}`,
    fromOrder,
    sources,
  });
export const endCall = (
  f: Fixture,
  voiceDeliveries: readonly string[] | undefined,
  lines: readonly (readonly ['user' | 'assistant', string])[] = short,
  authorized = true,
) =>
  f.storage.writeTaskCard({
    sessionId: 'selected',
    sessionVersion: 0,
    id: marker,
    createdAt: '2026-10-05T00:05:00.000Z',
    expectedRevision: null,
    task: { kind: 'voice_end', durationSeconds: 60 },
    observedVoiceCaptions: captionsOf(callId, lines),
    captionWriteCurrent: () => authorized,
    voiceDeliveries,
  });
export const window = (f: Fixture) =>
  f.storage.readProtectedPromptHistoryWindow('selected', 0, [], signal);
export const said = async (f: Fixture) =>
  spoken(await partsOf(f, marker)).map(([, text]) => text);
const count = async (f: Fixture, table: string) =>
  Number(
    (
      await f.db.execute(
        `SELECT count(*) AS n FROM conversation_voice_${table}`,
      )
    ).rows[0]!.n,
  );
const tables = [
  'call_origins',
  'deliveries',
  'delivery_sources',
  'delivery_periods',
];
export const counts = (f: Fixture) => Promise.all(tables.map(t => count(f, t)));
export const closed = async (f: Fixture, id: string) =>
  (await readClosedToModelUse(f.db, [id])).has(id);
export async function withFixture(run: (f: Fixture) => Promise<void>) {
  const f = await setup();
  try {
    await run(f);
  } finally {
    f.close();
  }
}
