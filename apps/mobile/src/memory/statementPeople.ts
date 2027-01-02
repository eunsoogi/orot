import { wordCase, wordsOf } from './statementWords';

// One group for each relative, so that "엄마" and "어머니" are one person.
const family: readonly string[] = [
  '엄마|어머니|어머님|모친|mother|mom',
  '아빠|아버지|아버님|부친|father|dad',
  '부모|부모님|parents',
  '외할머니|할머님|외할머님|grandmother',
  '외할아버지|할아버님|외할아버님|grandfather',
  '할머니',
  '할아버지',
  '시어머니|시어머님|장모|장모님',
  '시아버지|시아버님|장인|장인어른',
  '남편|husband',
  '아내|와이프|집사람|wife',
  '배우자',
  '오빠',
  '형|형님',
  '누나|누님',
  '언니',
  '동생|남동생|여동생|brother|sister',
  '아들|son',
  '딸|daughter',
  '아이|아기|애기|자녀|child',
  '손자|손녀',
  '이모',
  '고모',
  '삼촌|외삼촌',
  '사촌|cousin',
  '조카',
  '가족|family',
];
const others =
  '친구|남자친구|여자친구|남친|여친|동료|이웃|지인|애인|룸메이트|후배|선배|상사|부하|부하직원|직원|팀장|부장|과장|차장|대리|주임|사원|실장|본부장|대표|사장|이사|상무|전무|회장|점장|매니저|교수|강사|코치|트레이너|동창|동기|고객|손님|거래처|사람|분|걔|얘|그분|저분|이분|friend|colleague|neighbor|coworker|boss|manager|supervisor|director|professor|classmate|teammate|roommate|client|customer|acquaintance';
const groups = [...family, others].map(
  (names, index) =>
    [
      index === family.length ? 'other' : names,
      new RegExp(`^(?:${names})(?:님|분)?(?:들|네)?$`, 'u'),
    ] as const,
);
const honorificOther = /^[가-힣]{2,}님(?:들|네)?$/u;
const ending =
  /(?:께서는|께서|이랑|하고|한테|에게|의|도|랑|와|과|만|처럼|들이|들은)$/u;

/** The person that this word is, whatever its particle. */
function personIn(word: string): string | undefined {
  const { base } = wordCase(word);
  const candidates = [word, base, word.replace(ending, '')];
  const matched = groups.find(([, names]) =>
    candidates.some(name => names.test(name)),
  )?.[0];
  if (matched) return matched;
  return candidates.some(
    name => honorificOther.test(name) && !/다님(?:들|네)?$/u.test(name),
  )
    ? 'other'
    : undefined;
}

/** The other people that a text names. */
export const peopleIn = (text: string): ReadonlySet<string> =>
  new Set(wordsOf(text).flatMap(word => personIn(word) ?? []));

/** "저는 …" is about the person who writes. "제가 아는 …" need not be. */
export const speaksOfOneself = (sentence: string) =>
  /(?:^|\s)(?:저는|나는|난|저도|나도|i|i['’]m|my)(?=\s|$)/iu.test(sentence);

/** The person that a sentence is about: the first one that does something. */
function subjectOf(sentence: string): string | undefined {
  const words = wordsOf(sentence);
  const at = words.findIndex(word => personIn(word));
  if (at < 0) return undefined;
  const word = words[at]!;
  const acts =
    ['subject', 'topic'].includes(wordCase(word).case ?? '') ||
    /(?:께서|께서는|의|도|들이|들은|네)$/u.test(word) ||
    // "엄마 당뇨 있어요" leaves out the particle.
    (at < 2 && wordCase(word).case === undefined && !ending.test(word));
  return acts ? personIn(word) : undefined;
}
export const startsWithPerson = (sentence: string) =>
  subjectOf(sentence) !== undefined;

/** The opening subject can be carried into a later sentence without knowing
 * whether its noun is a name, a relation, or a title. */
export function leadingSubject(sentence: string) {
  const words = wordsOf(sentence);
  const at = words.findIndex(word =>
    ['subject', 'topic'].includes(wordCase(word).case ?? ''),
  );
  if (
    at < 0 ||
    words.slice(0, at).some(word => /(?:었|았|했|다|요)$/u.test(word))
  )
    return undefined;
  return words.slice(0, at + 1).join(' ');
}

/** A story about somebody who is not family. A sentence that does not say who
 * it is about goes on about the one before. */
export const isAboutSomebodyElse = (sentences: readonly string[]) =>
  sentences.every(
    (sentence, index) =>
      !speaksOfOneself(sentence) &&
      (subjectOf(sentence) ?? (index ? 'other' : undefined)) === 'other',
  );
