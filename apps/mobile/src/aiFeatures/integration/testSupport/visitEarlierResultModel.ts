import { visitConversationToolId } from '../../../agent/visitQuestions/conversationEvidenceTool';
import { appDataReads } from '../../../conversationTools/appDataReads';
import type { SyntheticVisitReply } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { questions } from '../../../routes/overview/testSupport/visitReplyScripts';
import {
  earlierResultQuery,
  sentVisitPhoto,
  visitMealName,
  type VisitRows,
} from './visitEarlierResultRecords';

export const visitQuestionTexts = {
  sleep: '수면 기록은 진료에서 어떻게 확인할까요?',
  photo: '손등 사진은 진료에서 어떻게 보여 드릴까요?',
  meal: `${visitMealName} 식사는 진료에서 어떻게 이야기할까요?`,
};

/** The alias of the evidence row that holds `text`: rows list their ID first. */
function aliasOf(sent: string, text: string) {
  const alias = sent
    .slice(0, Math.max(sent.lastIndexOf(text), 0))
    .match(/"evidence-\d+"/gu)
    ?.at(-1);
  if (!alias) throw new Error(`${text} was not sent to the model.`);
  return JSON.parse(alias) as string;
}

function draft(sent: string, rows: VisitRows): SyntheticVisitReply {
  const cited: (readonly [keyof typeof visitQuestionTexts, string])[] = [];
  if (rows.meal) cited.push(['meal', aliasOf(sent, visitMealName)]);
  if (rows.photo)
    cited.push(['photo', aliasOf(sent, sentVisitPhoto.observation)]);
  if (!cited.length) cited.push(['sleep', 'evidence-1']);
  const reply = JSON.parse(questions().text!);
  const [template] = reply.value.questions;
  reply.value.questions = cited.map(([kind, id]) => ({
    ...template,
    questionText: visitQuestionTexts[kind],
    evidenceIds: [id],
  }));
  reply.citations = cited.map(([, id]) => id);
  return { text: JSON.stringify(reply) };
}

type ClosedChoice = {
  readonly responseFormat?: {
    readonly name: string;
    readonly schema: {
      readonly properties: {
        readonly choice: { readonly enum: readonly string[] };
      };
    };
  };
};

/** Reads the photos and meals, then `pages` pages of earlier results, and
 * answers. The same script serves every route: a route that offers no read
 * gets the answer, and the 8K route first asks for a closed choice. */
export function visitEarlierResultModel(
  rows: VisitRows,
  pages: number,
  answer?: SyntheticVisitReply,
) {
  const reads = [
    ...(rows.photo || rows.meal ? [visitConversationToolId] : []),
    ...Array.from({ length: pages }, () => appDataReads.conversation),
  ];
  let calls = 0;
  const call = (name: string, sent: string): SyntheticVisitReply => {
    reads.shift();
    if (name === visitConversationToolId) {
      const args = { fromDate: '2026-10-01', toDate: '2026-10-07' };
      return { calls: [{ name, args }] };
    }
    const cursor = [...sent.matchAll(/"nextCursor":"([^"]+)"/gu)].at(-1)?.[1];
    const args = { query: earlierResultQuery, ...(cursor && { cursor }) };
    return { calls: [{ name, args }] };
  };
  return {
    /** Reads that the model still wanted when it had to answer or stop. */
    unread: () => reads.length,
    reply(offersTools: boolean, wire: unknown): SyntheticVisitReply {
      if (++calls > 30) throw new Error('unbounded model calls');
      const sent = JSON.stringify(wire).replace(/\\+"/gu, '"');
      const { responseFormat } = wire as ClosedChoice;
      const [next] = reads;
      if (responseFormat?.name === 'staged_read_selection') {
        const allowed = responseFormat.schema.properties.choice.enum;
        const choice =
          [next && `read:${next}`, 'ready_to_finalize'].find(
            wanted => wanted && allowed.includes(wanted),
          ) ?? 'needs_another_read';
        return { text: JSON.stringify({ choice }) };
      }
      if (next && offersTools) return call(next, sent);
      return answer ?? draft(sent, rows);
    },
  };
}
