import { visitConversationToolId } from '../../../agent/visitQuestions/conversationEvidenceTool';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  syntheticVisitProvider,
  visitModelId,
  type SyntheticVisitReply,
  type VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { questions } from '../../../routes/overview/testSupport/visitReplyScripts';
import {
  earlierResult,
  earlierResultWord,
  visitRegenerationMeals,
  visitRegenerationPhoto,
} from './visitRegenerationRecords';

/** What the model answers: one question for each kind of evidence. */
export const regeneratedQuestions = (tag: string) => ({
  earlier: `수면 기록과 이전 정리는 진료에서 어떻게 확인할까요${tag}?`,
  meal: `${visitRegenerationMeals[0]} 식사는 진료에서 어떻게 이야기할까요${tag}?`,
  photo: `손등 사진은 진료에서 어떻게 보여 드릴까요${tag}?`,
});

/** One model request as text, with the quotes of nested JSON unescaped. */
export const sentText = (wire: unknown) =>
  JSON.stringify(wire).replace(/\\+"/gu, '"');

/** The alias of the evidence row that holds `text`: rows list their ID first. */
export function aliasOf(sent: string, text: string) {
  const at = sent.lastIndexOf(text);
  const alias = sent
    .slice(0, Math.max(at, 0))
    .match(/"evidence-\d+"/gu)
    ?.at(-1);
  if (!alias) throw new Error(`${text} was not sent to the model.`);
  return JSON.parse(alias) as string;
}

/** A structured answer with one question for each text and its citations. */
export function questionsReply(
  rows: readonly (readonly [string, readonly string[]])[],
): SyntheticVisitReply {
  const reply = JSON.parse(questions().text!);
  const [template] = reply.value.questions;
  reply.value.questions = rows.map(([questionText, evidenceIds]) => ({
    ...template,
    questionText,
    evidenceIds,
  }));
  reply.citations = [...new Set(rows.flatMap(([, ids]) => ids))];
  return { text: JSON.stringify(reply) };
}

/** Reads the days that hold the synthetic meals and the sent photo. */
export const conversationPeriodRead = {
  name: visitConversationToolId,
  args: { fromDate: '2026-10-01', toDate: '2026-10-07' },
};
export const earlierResultsRead = (cursor?: string) => ({
  name: appDataReads.conversation,
  args: { query: earlierResultWord, ...(cursor && { cursor }) },
});

/** The choices of the 8K path, which first asks which read to run. */
export function closedChoices(wire: unknown) {
  const { responseFormat } = wire as { responseFormat?: ClosedChoice };
  return responseFormat?.name === 'staged_read_selection'
    ? responseFormat.schema.properties.choice.enum
    : undefined;
}

function answer(sent: string, tag: string): SyntheticVisitReply {
  const text = regeneratedQuestions(tag);
  // A model that could read no earlier result still asks about the record.
  const earlier = sent.includes(earlierResult(0))
    ? [aliasOf(sent, earlierResult(0))]
    : [];
  const rows = [
    [text.earlier, ['evidence-1', ...earlier]],
    [text.meal, [aliasOf(sent, visitRegenerationMeals[0]!)]],
    [text.photo, [aliasOf(sent, visitRegenerationPhoto.observation)]],
  ] as const;
  return questionsReply(rows);
}

/** Reads the meals and photos, then every page of earlier results, and
 * answers. It decides from the messages, as a model does. */
export function scriptedModel() {
  let tag = '';
  let reads = 0;
  let sentNow: string[] = [];
  const read = (sent: string) => {
    if (!reads) return conversationPeriodRead;
    const cursor = [...sent.matchAll(/"nextCursor":"([^"]+)"/gu)][reads - 2];
    if (reads > 1 && !cursor) return;
    return earlierResultsRead(cursor?.[1]);
  };
  return {
    start(next: string) {
      tag = next;
      reads = 0;
      sentNow = [];
    },
    /** Every earlier result that the model could read in this generation. */
    earlierRead: () =>
      new Set(sentNow.join('').match(/이전 정리 \d+번/gu) ?? []).size,
    reply(offersTools: boolean, wire: unknown): SyntheticVisitReply {
      const sent = sentText(wire);
      sentNow.push(sent);
      if (sentNow.length > 20) throw new Error('unbounded model calls');
      const allowed = closedChoices(wire);
      const next = read(sent);
      if (allowed) {
        const wanted = next && `read:${next.name}`;
        const choice =
          wanted && allowed.includes(wanted) ? wanted : 'ready_to_finalize';
        return { text: JSON.stringify({ choice }) };
      }
      if (!next || !offersTools) return answer(sent, tag);
      reads += 1;
      return { calls: [next] };
    },
  };
}
type ClosedChoice = {
  readonly name: string;
  readonly schema: {
    readonly properties: {
      readonly choice: { readonly enum: readonly string[] };
    };
  };
};

/** The selected model of one route, with its shared adapter. */
export function selectedModel(
  kind: VisitModelKind,
  model: Pick<ReturnType<typeof scriptedModel>, 'reply'>,
  beforeAnswer: () => Promise<unknown> | undefined = () => undefined,
) {
  const local = kind === 'on-device';
  const inner = syntheticVisitProvider(kind, model.reply);
  // The adapter stays the shared one. A test may act while a call runs, and a
  // closed native read answers as the real bridge does.
  const provider = new Proxy(inner, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      if (key === 'retireToolCallback') return async () => 'drained';
      if (key === 'generate')
        return async (...args: unknown[]) => {
          await beforeAnswer();
          return value.apply(target, args);
        };
      if (key === 'stream')
        return async function* (...args: unknown[]) {
          await beforeAnswer();
          yield* value.apply(target, args) as AsyncIterable<unknown>;
        };
      return value.bind(target);
    },
  });
  return {
    status: 'ready',
    provider,
    modelId: visitModelId,
    selection: { providerId: provider.id, modelId: visitModelId },
    recipient: local ? 'on-device' : 'Synthetic',
    remoteProcessing: !local,
    option: {
      provider,
      modelId: visitModelId,
      displayName: 'Synthetic',
      privacyBoundary: local ? 'on-device' : 'selected-context-remote',
      availability: { status: 'available' },
      contextWindowTokens: local ? 8192 : 200_000,
      ...(local ? { nativeContextAdmission: true } : {}),
    },
  } as never;
}
