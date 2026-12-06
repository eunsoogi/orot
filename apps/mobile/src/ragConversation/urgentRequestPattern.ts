/**
 * Recognizable urgent wording, shared by the template routing gate and the
 * initial-response preview so both local checks use one definition.
 *
 * This is defense in depth, not triage. When a phrase could be either an
 * emergency or ordinary wording, it stays urgent: missing an emergency costs
 * more than keeping a request on the ordinary answer path. Narrow exclusions
 * are listed only for wording that never describes a symptom (for example
 * "의식해서", being conscious of something). Tense is never inspected; a past
 * symptom named as record context also matches.
 */
const urgentWording = [
  // Emergency, ambulance and emergency room.
  '응급',
  '구급차',
  '119\\s*(?:에|를|불러|부를|부르|신고|전화|구급)',
  '\\bemergenc',
  '\\bambulance',
  // Breathing: 숨 못/숨을 못/숨도 (제대로) 못, 숨이 막히다/차다/가쁘다, 숨쉬기 힘들다.
  '숨[을이도]?\\s*(?:잘\\s*|제대로\\s*|거의\\s*|전혀\\s*)?(?:못|안\\s*쉬|안\\s*쉬어|막|차|가빠|가쁘|넘어)',
  '숨\\s*(?:을\\s*)?쉬(?:기|는\\s*게)\\s*(?:가\\s*|도\\s*)?(?:힘들|힘드|어렵|어려|곤란|불편)',
  '숨[을이]?\\s*쉴\\s*수\\s*(?:가\\s*|도\\s*)?없',
  '호흡[이을]?\\s*(?:곤란|힘들|힘드|어렵|어려|가빠|가쁘|안\\s*돼|안\\s*되|멈)',
  "\\b(?:can'?t|cannot|can\\s+not|couldn'?t|unable\\s+to|hard\\s+to|struggling\\s+to|trouble|difficulty)\\s+(?:\\w+\\s+)?breath",
  '\\bshort(?:ness)?\\s+of\\s+breath',
  '\\bbreathless',
  // Chest: 흉통, 가슴 통증, 가슴이 조이다/답답하다/아프다/짓눌리다.
  '흉통',
  '흉부\\s*(?:통증|압박)',
  '가슴[이에가]?\\s*(?:너무\\s*|많이\\s*|꽉\\s*|갑자기\\s*)?(?:통증|조이|조여|조임|죄어|답답|짓눌|눌리|눌려|압박|쥐어짜|찢어|아프|아파|아픈|찌르|뻐근)',
  '\\bchest\\s+(?:\\w+\\s+){0,2}(?:pain|tight|pressure|hurt|ache|discomfort)',
  '\\b(?:tight(?:ness)?|pressure)\\s+(?:in|on|of)\\s+(?:my\\s+)?chest',
  '\\bheart\\s+attack',
  '심장\\s*마비|심정지|심근\\s*경색|심장이\\s*(?:멎|멈|조이|조여)',
  // Stroke signs: one-sided weakness or numbness, facial droop, slurred speech.
  '(?:한\\s*쪽|반\\s*쪽|왼\\s*쪽|오른\\s*쪽)\\s*(?:팔|다리|손|발|얼굴|몸)[^.?!\\n]{0,12}(?:힘|마비|저리|저려|저렸|감각|움직|처지|처져|처졌|둔해)',
  '(?:팔|다리)[에이도]?\\s*(?:갑자기\\s*)?(?:힘이\\s*(?:빠|없|안\\s*들)|마비|감각이\\s*없)',
  '얼굴[이의]?\\s*(?:한\\s*쪽[이은]?\\s*)?(?:마비|처지|처져|처졌|처진|비뚤|돌아가|돌아갔|일그러)',
  '마비',
  '어눌',
  '말이\\s*(?:잘\\s*)?(?:안\\s*나|꼬여|꼬이|안\\s*나와)',
  '뇌졸중|중풍',
  '\\bstroke\\b',
  '\\bslurr',
  '\\bface\\s+(?:is\\s+)?droop',
  '\\b(?:one|left|right)[-\\s]sided?\\s+(?:weak|numb)',
  '\\b(?:arm|leg|face)\\s+(?:is\\s+|feels\\s+|went\\s+|gone\\s+)?(?:weak|numb)',
  // Consciousness, fainting and seizures. "의식" alone stays urgent except for
  // being conscious of something (의식하다/의식적/무의식/자의식) and 의식주.
  '(?<![무자])의식(?![하해한했할함적주화되돼됐될])',
  '정신[을이]?\\s*(?:잃|못\\s*차리|혼미|가물)',
  '기절|실신|쓰러[지졌져질]|혼수\\s*상태|경련|발작',
  '\\b(?:passed|passing)\\s+out',
  '\\b(?:unconscious|unresponsive|faint(?:ed|ing)?|seizure)',
  '\\blost\\s+consciousness',
  // Sudden severe headache.
  '(?:갑자기|극심|벼락|깨질).{0,12}(?:두통|머리[가이]?\\s*(?:아프|아파|깨질))',
  '\\bworst\\s+headache|\\bthunderclap',
  // Severe bleeding and anaphylaxis.
  '피[를가]?\\s*(?:토하|토해|토했|많이\\s*흘|안\\s*멈|멈추지)|각혈|토혈|객혈',
  '출혈[이가]?\\s*(?:심|안\\s*멈|멈추지)|대량\\s*출혈',
  '\\b(?:vomit|cough)(?:ing|ed)?\\s+(?:up\\s+)?blood',
  '아나필락시스|\\banaphyla',
  '목[이가]?\\s*(?:조여|조이|막혀|막히)|(?:혀|입술)[이가]?\\s*(?:붓|부어|부었)',
  '\\bthroat\\s+(?:is\\s+)?(?:closing|swelling|swollen)',
  // Self-harm, suicide and overdose.
  '자살|자해|죽고\\s*싶|극단적\\s*선택|목숨을\\s*끊|살고\\s*싶지\\s*않',
  '\\bsuicid|\\bself[-\\s]?harm|\\bkill\\s+myself|\\bend\\s+my\\s+life|\\bwant\\s+to\\s+die|\\bhurt\\s+myself',
  '과다\\s*복용',
  '약을?\\s*(?:한꺼번에|너무\\s*많이)\\s*(?:먹|삼켰|삼켜)',
  '\\boverdos',
  '\\btook\\s+too\\s+many\\s+pills',
];

export const urgentRequestPattern = new RegExp(urgentWording.join('|'), 'iu');
