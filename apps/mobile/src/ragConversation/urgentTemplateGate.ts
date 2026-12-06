import { urgentRequestPattern } from './initialResponse';

// Present-tense or ongoing wording anywhere in the request keeps it urgent.
const currentSymptom =
  /(?:지금|현재|방금|오늘|요즘|계속|갑자기|아직|자꾸|심해|심하|아파요|아프|쉬겠|있어요|같아요|now|current|still|suddenly|worse|right now)/iu;
// A symptom named as a past record or period, used only as report context.
const pastContext =
  /(?:지난|저번|작년|예전|과거|이전|전에|기록|last\s+(?:week|month|year)|previous|past|history|record)/iu;

/**
 * Deterministic safety gate for template routing. A request with recognizable
 * urgent wording never reaches the template router, executors, saves or
 * consent prompts, whatever a router would choose; it stays on the ordinary
 * answer path. The only exception is a symptom that every urgent sentence
 * frames as a past record, with no present or ongoing wording anywhere.
 * Ambiguous wording stays blocked.
 */
export function blocksTemplateForUrgency(request: string): boolean {
  if (!urgentRequestPattern.test(request)) return false;
  if (currentSymptom.test(request)) return true;
  return request
    .split(/[.!?。\n]+/u)
    .some(
      sentence =>
        urgentRequestPattern.test(sentence) && !pastContext.test(sentence),
    );
}
