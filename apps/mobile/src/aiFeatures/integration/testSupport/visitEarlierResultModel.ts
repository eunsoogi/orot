import type { SyntheticVisitReply } from '../../../routes/overview/testSupport/syntheticVisitReplies';
import {
  aliasOf,
  closedChoices,
  conversationPeriodRead,
  earlierResultsRead,
  questionsReply,
  regeneratedQuestions,
  sentText,
} from './visitRegenerationModel';
import {
  visitRegenerationMeals,
  visitRegenerationPhoto,
  type VisitRecordAmounts,
} from './visitRegenerationRecords';

export const visitQuestionTexts = {
  ...regeneratedQuestions(''),
  sleep: '수면 기록은 진료에서 어떻게 확인할까요?',
};

function draft(sent: string, rows: VisitRecordAmounts) {
  const { meal, photo, sleep } = visitQuestionTexts;
  const cited: [string, string[]][] = [];
  if (rows.meals)
    cited.push([meal, [aliasOf(sent, visitRegenerationMeals[0]!)]]);
  if (rows.photo)
    cited.push([photo, [aliasOf(sent, visitRegenerationPhoto.observation)]]);
  return questionsReply(cited.length ? cited : [[sleep, ['evidence-1']]]);
}

/** Reads the photos and meals, then `pages` pages of earlier results, and
 * answers. The same script serves every route: a route that offers no read
 * gets the answer, and the 8K route first asks for a closed choice. */
export function visitEarlierResultModel(
  rows: VisitRecordAmounts,
  pages: number,
  answer?: SyntheticVisitReply,
) {
  let period = Boolean(rows.photo || rows.meals);
  let left = pages;
  let calls = 0;
  const wanted = (sent: string) => {
    if (period) return conversationPeriodRead;
    if (!left) return;
    return earlierResultsRead(
      [...sent.matchAll(/"nextCursor":"([^"]+)"/gu)].at(-1)?.[1],
    );
  };
  return {
    /** Pages that the model still wanted when it had to answer or stop. */
    unread: () => left,
    reply(offersTools: boolean, wire: unknown): SyntheticVisitReply {
      if (++calls > 30) throw new Error('unbounded model calls');
      const sent = sentText(wire);
      const next = wanted(sent);
      const allowed = closedChoices(wire);
      if (allowed) {
        const choice =
          [next && `read:${next.name}`, 'ready_to_finalize'].find(
            option => option && allowed.includes(option),
          ) ?? 'needs_another_read';
        return { text: JSON.stringify({ choice }) };
      }
      if (!next || !offersTools) return answer ?? draft(sent, rows);
      if (period) period = false;
      else left -= 1;
      return { calls: [next] };
    },
  };
}
