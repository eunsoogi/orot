import { isReferentialHistoryCommand } from '../manualHistory/conversationHistoryIntent';
import { conversationToolIds as ids } from './conversationToolDeclarations';

// Only an explicit, whole-message reference can produce a local refusal.
// This recognition never grants a tool, picks an original or authorizes a write.
const references = [
  [ids.answer, /^(?:답(?:변)?|answer|reply)$/iu],
  [ids.dailyReport, /^(?:일일\s*보고서|daily report)$/iu],
  [ids.healthSummary, /^(?:건강\s*요약(?:서)?|health summary)$/iu],
  [ids.possibilities, /^(?:질병\s*가능성\s*보고서|possibilities report)$/iu],
  [ids.visitQuestions, /^(?:진료\s*질문(?:들|\s*목록)?|visit questions)$/iu],
] as const;

export function missingGeneratedSave(
  request: string,
  actions: readonly { id: string }[],
) {
  const text = request.trim();
  const target =
    /^(?:(?:이|그|방금|직전|앞의|이전)\s*)?([^.!?\n]{1,36}?)(?:을|를)?\s*(?:기억에\s*)?(?:저장|기억|보관)해(?:\s*(?:줘|주세요))?[.!。]?$/u.exec(
      text,
    )?.[1] ??
    /^(?:please\s+)?(?:save|remember|bookmark)\s+(?:this|that|the|your)\s+(?:last\s+)?([a-z ]{1,36})[.!]?$/iu.exec(
      text,
    )?.[1];
  if (!target) return false;
  const has = (id: string) => actions.some(action => action.id === id);
  if (/^(?:보고서|report)$/iu.test(target))
    return (
      !has(ids.dailyReport) &&
      !has(ids.possibilities) &&
      !has(ids.healthSummary)
    );
  const match = references.find(([, expression]) => expression.test(target));
  return Boolean(match && !has(match[0]));
}

/** Whether the whole message only points at something already on screen to
 * save. Such a message states nothing about the user. */
export const namesStoredOriginal = (request: string) =>
  isReferentialHistoryCommand(request) || missingGeneratedSave(request, []);
