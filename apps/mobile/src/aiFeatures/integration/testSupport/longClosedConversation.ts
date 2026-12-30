import { appleContextTokenCounter } from '../../../providers/apple/contextTokenCounter';
import { onDeviceConversationMeter } from './onDeviceConversationMeter';
import {
  answersBefore,
  places,
  type ClosingReason,
} from '../../../storage/testSupport/closedAnswers';
import type { Fixture } from '../../../storage/testSupport/closingReasons';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  selectableModels,
  turnsIn,
  type SelectableModel,
} from './closedAnswerRoutes';

export const isSummaryRequest = (body: string) =>
  body.includes('You condense the earlier');
/** Private Cloud Compute gets the latest turns and no stored summary. */
export const modelsWithSummary = selectableModels.filter(
  model => model !== 'pcc',
);
/** This synthetic window brackets the measured whole request (5962) and its
 * minimum verbatim tail (2941) after the shared 1280-token planning reserve.
 * The older 4096-token mock could not fit even that tail. No SDK limit changes. */
export const closedSummaryAppleWindow = 6656;
export const closedSummaryAppleRoom = closedSummaryAppleWindow - 1280;
export const laterTurns = [1, 2, 3, 4, 5].map(n => `later${n}`);

/** A conversation that is too long to send in full: the older turns go out as
 * one stored summary, which names what the model was asked to condense.
 * `prepare` adds to the conversation before the first request. */
export async function longConversation(
  reason: ClosingReason,
  model: SelectableModel,
  prepare?: (f: Fixture) => Promise<unknown>,
  alsoNames: (body: string) => readonly string[] = () => [],
  padding = model === 'apple' ? 700 : 20_000,
) {
  const f = await answersBefore(reason, 'near', {
    padding,
    later: laterTurns.length,
  });
  await prepare?.(f);
  // The production Apple resolver always offers the native meter. Host tests
  // must provide its existing synthetic serialized-piece count on this route.
  const meter = model === 'apple' ? onDeviceConversationMeter() : undefined;
  if (meter) {
    jest
      .spyOn(appleContextTokenCounter, 'requestPieces')
      .mockImplementation(meter.requestPieces);
    jest
      .spyOn(appleContextTokenCounter, 'countPieces')
      .mockImplementation(meter.countPieces);
  }
  let summaries = 0;
  const { bodies, restore } = await selectSyntheticModel(
    model,
    body =>
      isSummaryRequest(body)
        ? `SUMMARY-${++summaries}-TEXT ${[...turnsIn(body, places), ...alsoNames(body)].join(' ')}`
        : conversationAnswer,
    meter ? closedSummaryAppleWindow : undefined,
  );
  const { sendRagMessage } = conversationServices(f);
  return {
    ...f,
    async measuredWires() {
      if (!meter) return [];
      return Promise.all(
        meter.measuredRequests.map(async request => ({
          tokens: await meter.measure(request),
          tools: request.tools?.length ?? 0,
        })),
      );
    },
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
