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
  '친구|남자친구|여자친구|남친|여친|동료|이웃|지인|애인|룸메이트|후배|선배|상사|부하직원|직원|팀장|부장|과장|차장|주임|사원|실장|본부장|사장|상무|전무|회장|점장|매니저|교수|강사|코치|트레이너|동창|고객|손님|거래처|사람|분|걔|얘|그분|저분|이분|friend|colleague|neighbor|coworker|boss|manager|supervisor|director|professor|classmate|teammate|roommate|client|customer|acquaintance';
const groups = [...family, others].map(
  (names, index) =>
    [
      index === family.length ? 'other' : names,
      new RegExp(`^(?:${names})(?:님|분)?(?:들|네)?$`, 'u'),
    ] as const,
);
const honorificOther = /^[가-힣]{2,}님(?:들|네)?$/u;
const contextualTitle = /^(?:이사|대표|부하|대리|동기)$/u;
const contextualHonorific = /^(?:이사|대표|부하|대리|동기)분(?:들|네)?$/u;
const workplacePrefix =
  /^(?:회사|부서|직장|조직|법인|업체|사내|팀|영업|인사|개발|기획|마케팅|경영|법무|재무|학교|대학|입사)(?:의|에|에서|내)?$/u;
const nonSurnameOneChar =
  /^(?:제|내|네|그|이|저|한|두|세|다|더|또|안|못|수|것|거|집|전|후|잘|좀|꼭|참|곧|막|늘|꽤|왜|뭐|몇|옆|앞|뒤|위|밖|속|중|간|별|각|매|약|병|일|달|해|날|밤|낮|봄)$/u;
const isSurname = (word?: string) =>
  Boolean(word && /^[가-힣]$/u.test(word) && !nonSurnameOneChar.test(word));
const hasPersonParticle = (word: string) =>
  ['subject', 'topic'].includes(wordCase(word).case ?? '') ||
  /(?:께서|께서는|의|도|한테|에게|이랑|하고|랑|와|과|들|들이|들은|네)$/u.test(
    word,
  );
const nonPersonLoadNext = /^(?:검사|테스트|심전도|초음파|운동|량|값)/u;
const nonPersonMoveNext =
  /^(?:후|전|계획|준비|날|날짜|짐|비용|업체|센터|갈|갔|왔|가|오|예정)/u;
const nonPersonRepNext = /^(?:증상|메뉴|음식|사례|항목)/u;
const nonPersonProxyNext = /^(?:운전|수령|처방|결제|구매)/u;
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
    name =>
      contextualHonorific.test(name) ||
      (honorificOther.test(name) && !/다님(?:들|네)?$/u.test(name)),
  )
    ? 'other'
    : undefined;
}

/** Disambiguate homonym titles (이사/대표/부하/대리/동기) from medical or
 * everyday nouns using surrounding surname, workplace, particle, and noun context. */
function personAt(words: readonly string[], index: number): string | undefined {
  const word = words[index]!;
  const direct = personIn(word);
  if (direct) return direct;
  const { base } = wordCase(word);
  const stem = [word, base, word.replace(ending, '')].find(candidate =>
    contextualTitle.test(candidate),
  );
  if (!stem) return undefined;
  const prev1 = words[index - 1];
  const next = words[index + 1];
  const hasPersonPrefix =
    isSurname(prev1) ||
    Boolean(prev1 && workplacePrefix.test(prev1)) ||
    (prev1 === '우리' && hasPersonParticle(word));
  if (stem === '이사')
    return hasPersonPrefix && !(next && nonPersonMoveNext.test(next))
      ? 'other'
      : undefined;
  if (stem === '부하')
    return (hasPersonPrefix || prev1 === '제' || prev1 === '내') &&
      !(next && nonPersonLoadNext.test(next))
      ? 'other'
      : undefined;
  if (stem === '대표')
    return (hasPersonPrefix || hasPersonParticle(word)) &&
      !(next && nonPersonRepNext.test(next))
      ? 'other'
      : undefined;
  if (stem === '대리')
    return (hasPersonPrefix || hasPersonParticle(word)) &&
      !(next && nonPersonProxyNext.test(next))
      ? 'other'
      : undefined;
  return (hasPersonPrefix || hasPersonParticle(word)) &&
    !(next && /^부여/u.test(next))
    ? 'other'
    : undefined;
}

/** The other people that a text names. */
export const peopleIn = (text: string): ReadonlySet<string> => {
  const words = wordsOf(text);
  return new Set(words.flatMap((_, index) => personAt(words, index) ?? []));
};

/** "저는 …" is about the person who writes. "제가 아는 …" need not be. */
export const speaksOfOneself = (sentence: string) =>
  /(?:^|\s)(?:저는|나는|난|저도|나도|i|i['’]m|my)(?=\s|$)/iu.test(sentence);

/** The person that a sentence is about: the first one that does something. */
function subjectOf(sentence: string): string | undefined {
  const words = wordsOf(sentence);
  const at = words.findIndex((_, index) => personAt(words, index));
  if (at < 0) return undefined;
  const word = words[at]!;
  const acts =
    ['subject', 'topic'].includes(wordCase(word).case ?? '') ||
    /(?:께서|께서는|의|도|들이|들은|네)$/u.test(word) ||
    // "엄마 당뇨 있어요" or "우리 부서 김 과장 천식이 있어요" leaves out the particle.
    ((at < 2 || isSurname(words[at - 1])) &&
      wordCase(word).case === undefined &&
      !ending.test(word));
  return acts ? personAt(words, at) : undefined;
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
