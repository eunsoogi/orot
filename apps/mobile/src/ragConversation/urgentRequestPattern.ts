/**
 * Recognizable urgent wording, shared by the template routing gate and the
 * initial-response preview so both local checks use one definition.
 *
 * This is defense in depth, not triage. When a phrase could be either an
 * emergency or ordinary wording, it stays urgent: missing an emergency costs
 * more than keeping a request on the ordinary answer path. Tense is never
 * inspected; a past symptom named as record context also matches.
 *
 * Korean wording is matched as a body part or topic followed, within one
 * clause, by a symptom predicate. The bounded gap lets adverbs, particles and
 * conjugations vary ("가슴이 계속 아파요", "가슴을 쥐어짜는", "가슴이 아팠어요")
 * without listing each phrase. Every gap is bounded and the pattern has no
 * nested unbounded repetition, so matching stays linear in the input length.
 */

/** Up to ten characters inside one clause, for adverbs, particles and endings. */
const gap = '[^.?!\\n]{0,10}';
/** At most one short word, for short predicates such as 차 or 막 that would
 * otherwise match unrelated words further along the clause. */
const word = '(?:[^\\s.?!]{1,4}\\s+)?';

const urgentWording = [
  // Emergency, ambulance, calls for help. 119 matches as a call (119 불러,
  // 119에 전화) or on its own, never as a number such as a heart rate.
  '응급',
  '구급차',
  '살려\\s*(?:줘|주세요|줘요|달라)',
  `(?<![\\d.])119(?![\\d.])\\s*(?:에|를|로|을|번)?\\s*(?:(?:좀|빨리|지금|당장|어서)\\s*){0,2}(?:전화|신고|불러|부르|부를|부릅|연락|출동|와|구급)`,
  '^[\\s!.?~]*119[\\s!.?~]*$',
  '\\bcall\\s+(?:9-?1-?1|1-?1-?9|an?\\s+ambulance)\\b',
  '(?<![\\d.])911(?![\\d.])',
  '\\bemergenc',
  '\\bambulance',
  // Breathing.
  `(?:숨|호흡)${gap}(?:못|안\\s*쉬|안\\s*돼|안\\s*되|힘들|힘드|힘듦|힘겨|버거|어렵|어려|곤란|답답|헐떡|거칠|가빠|가쁘|가팠|쉬지\\s*않|쉬질\\s*않|멈|멎|불편)`,
  `숨[이도가을]?\\s*${word}(?:차|찼|차올|막|넘어)`,
  '숨[을이]?\\s*쉴\\s*수\\s*(?:가\\s*|도\\s*)?없',
  '질식|기도[가이]?\\s*막|목에\\s*(?:[^.?!\\n]{0,8})걸(?:렸|려|린)',
  "\\b(?:can'?t|cannot|can\\s+not|couldn'?t|unable\\s+to|hard\\s+to|struggling\\s+to|trouble|difficulty|not|stopped|isn'?t|wasn'?t|no\\s+longer)\\s+(?:\\w+\\s+){0,2}breath",
  '\\bshort(?:ness)?\\s+of\\s+breath|\\bout\\s+of\\s+breath|\\bbreathless|\\bgasping|\\bchoking|\\bwheez',
  // Chest.
  '흉통',
  `(?:가슴|명치|심장|흉부)${gap}(?:통증|아프|아파|아퍼|아팠|아픈|조이|조여|조였|조임|죄어|답답|짓눌|눌리|눌려|눌렸|눌리는|압박|쥐어짜|쥐어|찢어|찌르|찌릿|뻐근|터질|쑤시|저리|저려|멎|멈)`,
  '\\bchest\\s+(?:\\w+\\s+){0,2}(?:pain|tight|pressure|hurt|ache|discomfort)',
  '\\b(?:pain|tight(?:ness)?|pressure|ache)\\s+(?:\\w+\\s+){0,2}(?:in|on|of)\\s+(?:my\\s+|the\\s+)?chest',
  '\\bheart\\s+attack',
  '심장\\s*마비|심정지|심근\\s*경색',
  // Stroke signs: weakness, numbness, droop or loss of control on one side,
  // speech and sudden vision loss.
  `(?:팔|다리|손|발|얼굴|입|입꼬리|몸|혀|눈)${gap}(?:힘이\\s*(?:빠|없|안\\s*들|풀)|힘[이을]?\\s*못|마비|저리|저려|저렸|감각|처지|처져|처졌|처진|비뚤|돌아가|돌아갔|꼬여|꼬였|꼬이|말을?\\s*안\\s*들|안\\s*보|움직이지|안\\s*움직|못\\s*움직|떨려|떨리)`,
  `(?:말|발음)[이을가]?\\s*${word}(?:꼬|안\\s*나|못\\s*하|어눌|이상|안\\s*돼|새)`,
  '(?:한\\s*쪽|반\\s*쪽|왼\\s*쪽|오른\\s*쪽)\\s*(?:팔|다리|손|발|얼굴|몸)[^.?!\\n]{0,12}(?:힘|마비|저리|저려|저렸|감각|움직|처지|처져|처졌|둔해)',
  '얼굴[이의]?\\s*(?:한\\s*쪽[이은]?\\s*)?일그러',
  '걸을\\s*수\\s*(?:가\\s*|도\\s*)?없|못\\s*일어나',
  '마비',
  '어눌',
  '뇌졸중|중풍',
  '\\b(?:heat)?stroke\\b',
  '\\bslurr',
  '\\bface\\s+(?:is\\s+)?droop',
  '\\b(?:one|left|right)[-\\s]sided?\\s+(?:weak|numb)',
  '\\bnumb(?:ness)?\\b',
  '\\b(?:arm|leg|face|hand)\\s+(?:is\\s+|feels\\s+|went\\s+|gone\\s+)?(?:weak|numb)',
  "\\b(?:can'?t|cannot|unable\\s+to)\\s+(?:move|speak|talk|feel)\\b",
  '\\bsudden\\s+confusion',
  // Consciousness, fainting and seizures. "의식" alone stays urgent except for
  // being conscious of something (의식하다/의식적/무의식/자의식) and 의식주.
  '(?<![무자])의식(?![하해한했할함적주화되돼됐될])',
  '정신[을이]?\\s*(?:잃|못\\s*차리|혼미|가물)',
  '기절|실신|쓰러[지졌져질짐진]|혼수\\s*상태|경련|발작',
  '깨워도\\s*(?:안|못)|반응[이가을]?\\s*(?:없|안)|축\\s*늘어|거품[을]?\\s*(?:물|무)',
  '(?<!(?:축구|야구|농구|배구|게임|운동|시합|경주)\\s?)경기[를가]?\\s*(?:해|하|했|일으|중)|열\\s*경기',
  '\\b(?:passed|passing)\\s+out|\\bcollapsed?\\b|\\bseizing|\\bconvuls',
  "\\b(?:won'?t|will\\s+not|can'?t|not)\\s+wake\\b",
  '\\b(?:unconscious|unresponsive|faint(?:ed|ing)?|seizure)',
  '\\blost\\s+consciousness',
  // Sudden or worst-ever headache.
  '(?:갑자기|극심|벼락|깨질).{0,12}(?:두통|머리[가이]?\\s*(?:아프|아파|깨질))',
  `머리[가이]?\\s*${word}(?:깨질|터질|쪼개질)`,
  `(?:제일|가장|최악|극심|벼락)${gap}두통`,
  '\\b(?:worst|sudden\\s+severe|severe\\s+sudden)\\s+headache|\\bthunderclap',
  // Severe bleeding.
  `(?:피|코피)[가를이]?${gap}(?:계속\\s*나|많이|철철|안\\s*멈|안\\s*멎|멈추지|멈추질|멎지|멎질|토하|토해|토했|쏟)`,
  `(?:출혈|하혈)${gap}(?:심|안\\s*멈|멈추지|멈추질|많)|하혈|대량\\s*출혈|지혈[이가]?\\s*(?:안|되지|이\\s*안)`,
  '각혈|토혈|객혈',
  "\\bbleeding\\s+(?:won'?t|will\\s+not|doesn'?t|does\\s+not|heavily|badly|a\\s+lot)|\\bstop\\s+the\\s+bleeding|\\blosing\\s+(?:a\\s+lot\\s+of\\s+)?blood",
  '\\b(?:vomit|cough)(?:ing|ed)?\\s+(?:up\\s+)?blood',
  // Throat swelling and anaphylaxis.
  `목[이가]?\\s*${word}(?:조여|조이|조였|막혀|막히|막혔)|목구멍${gap}(?:붓|부어|부었|막|조)`,
  '(?:혀|입술)[이가]?\\s*(?:붓|부어|부었)',
  '아나필락시스|\\banaphyla|알레르기\\s*쇼크|\\ballergic\\s+(?:shock|reaction)',
  '\\bthroat\\s+(?:is\\s+)?(?:closing|swelling|swollen)',
  // Self-harm and suicide.
  '자살|자해|죽고\\s*싶|죽어\\s*버리|죽을래|극단적\\s*선택|살기\\s*싫|살고\\s*싶지\\s*않|끝내고\\s*싶|뛰어내리',
  `목숨[을]?\\s*(?:끊|버리)|사는\\s*(?:게|것이)${gap}(?:의미\\s*없|싫|끝내)|손목[을]?${gap}(?:그었|긋|그어)`,
  "\\bsuicid|\\bself[-\\s]?harm|\\bkill\\s+myself|\\bend\\s+(?:my\\s+life|it\\s+all)|\\bwan(?:t|na)\\s+(?:to\\s+)?die|\\bdon'?t\\s+want\\s+to\\s+live|\\bhurt\\s+myself|\\bcut\\s+myself",
  // Overdose and poisoning.
  '과다\\s*복용|과량\\s*복용',
  `(?:약|수면제|진통제|알약|타이레놀|해열제|안정제|항우울제|두통약|감기약)[을를]?${gap}(?:한꺼번에|한\\s*번에\\s*다|너무\\s*많이|많이\\s*(?:먹|삼)|한\\s*통|통째|다\\s*먹|다\\s*삼켰|과량|(?:[2-9]\\d|\\d{3,})\\s*(?:알|정))`,
  '독버섯|농약|독극물|(?:가스|일산화탄소|약물|식)\\s*중독|세제[를을]?\\s*(?:마셨|먹었|삼켰)',
  'overdos|\\bOD\\b|\\btook\\s+(?:a\\s+whole\\s+bottle|too\\s+many)|\\bpoison',
  // Other injuries.
  '화상[을]?\\s*(?:입|당)|심한\\s*화상|교통\\s*사고|뼈[가이]?\\s*(?:튀어|부러)',
  `부딪(?:히|혀|쳤)${gap}토`,
  '열[이가]?\\s*(?:39|4\\d)\\s*도|목[이가]?\\s*뻣뻣',
  '배[가]?[^.?!\\n]{0,6}(?:칼로|찢어|찌르듯)',
  '\\bsevere(?:ly)?\\s+burn|\\bcar\\s+accident',
];

export const urgentRequestPattern = new RegExp(urgentWording.join('|'), 'iu');

/**
 * A general knowledge question about an urgent condition, such as "흉통이
 * 뭐야" or "뇌졸중 증상이 뭐야". Product decision: these keep the ordinary
 * routing of other information questions. The exception never covers text
 * that also reports a symptom, names a person or a time, uses a statement
 * ending, or asks for a deliverable, so "흉통이 있는데 이게 뭐야" and
 * "지난달 흉통 기록이 언제였지?" stay urgent.
 */
const informationCue =
  /(?:뭐야|뭐예요|뭔가요|뭐지|뭐임|무엇|이란|란\s*뭐|증상|원인|이유|차이|예방|대처|방법|어떻게|알려|궁금|정의|종류|비용|기준|응급\s*처치|\bwhat\b|\bwhy\b|\bhow\b|\bsymptoms?\b|\bcauses?\b|\bsigns?\b|\bprevention\b|\bhotline\b|\btips\b)/iu;
/** Every Hangul syllable whose final consonant is ㅆ. In conversation these
 * are past or present-perfect forms (아팠, 갔, 했, 있), so any of them marks a
 * report rather than a general question. */
const doubleSiotSyllables = Array.from({ length: 19 * 21 }, (_, index) =>
  String.fromCharCode(0xac00 + index * 28 + 20),
).join('');
const reportCue = new RegExp(
  [
    // Time, people and first person.
    '지금|방금|아까|계속|자꾸|갑자기|오늘|어제|요즘|며칠|째|지난|작년|저번',
    '저는|제가|내가|나는|난\\s|우리|엄마|아빠|아이|아기|애가|남편|아내|친구|할머니|할아버지|동생|언니|오빠|누나|형이',
    // Statement and report endings.
    '있어|있는데|있고|있음|있다|없어|났|아파|아팠|아픈데|아프고|아프네|아프다',
    '어요|아요|여요|해요|돼요|워요|져요|겠|는데|은데|한데|픈데|운데|인데|싶|싫|같아|같은|같다',
    `[${doubleSiotSyllables}]`,
    // Informal present forms of symptom predicates ("피가 안 멈춰", "숨이 차").
    '아퍼|멈춰|멎어|막혀|조여|저려|떨려|빠져|꼬여|부어|토해|흘러|안\\s*멈|안\\s*멎|안\\s*돼|못\\s*쉬|숨이?\\s*차(?:요|[\\s,.?!]|$)',
    // Deliverables and records.
    '만들|다시|요약|보고서|질문으로|정리|기록|저장',
    "\\b(?:i|i'm|im|i've|i'd|my|me|we|our|us|he|she|his|her|him|they|their|them|now|currently|still|today|tonight)\\b",
  ].join('|'),
  'iu',
);

/**
 * Normalizes input before matching: NFKC folds full-width letters, digits and
 * spaces and composes decomposed Hangul; format characters such as zero-width
 * spaces and joiners, BOM, soft hyphen and word joiner are removed; curly
 * apostrophes become ASCII; any run of whitespace, including line breaks,
 * becomes one space so a symptom split across lines still matches.
 */
export function normalizeUrgentInput(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[‘’ʼ′]/gu, "'")
    .replace(/\s+/gu, ' ');
}

/** True when the request contains urgent wording and is not a pure general
 * knowledge question about it. */
export function matchesUrgentWording(text: string): boolean {
  const normalized = normalizeUrgentInput(text);
  if (!urgentRequestPattern.test(normalized)) return false;
  return !(informationCue.test(normalized) && !reportCue.test(normalized));
}
