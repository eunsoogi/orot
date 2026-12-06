/**
 * Recognizable urgent wording, shared by the template routing gate and the
 * initial-response preview so both local checks use one definition.
 *
 * This is a deterministic high-recall floor, not triage. Product decision:
 * any request that carries symptom, body-part or crisis vocabulary stays on
 * the ordinary and urgent answer path, whatever its form. Questions ("숨이 안
 * 쉬어지는 이유가 뭐야"), third-person wording, past context and requests for
 * a deliverable are not exceptions. The single exception is 119 written as a
 * number ("심박수 119를 넘었어요"); a call for 119 stays urgent.
 *
 * The vocabulary is grouped in two tiers:
 * - Crisis vocabulary that is rarely ordinary (가슴, 숨, 호흡, 흉통, 자살,
 *   경련 and similar) matches wherever it appears, so word order, endings,
 *   adverbs, punctuation and emoji between words do not matter. Only fixed
 *   everyday compounds are excluded (닭가슴살, 가슴 운동, 한숨, 숨은, 숨겨,
 *   호흡기, 복식 호흡).
 * - Common words (피, 약, 눈, 입, 말, 팔, 다리, 머리) match only as a
 *   standalone word or with a symptom predicate in the same clause, so words
 *   such as 피곤, 피자, 요약, 약속 and ordinary tingling or shaking do not.
 *
 * Every gap is bounded and the pattern has no nested unbounded repetition, so
 * matching stays linear in the input length. Flags are `iu` (no `g` or `y`).
 */

/** Up to sixteen characters inside one clause. */
const gap = '[^.?!]{0,16}';
/** Separators between English words, including punctuation ("Can't. Breathe."). */
const en = String.raw`[\s.,!?;:'"-]+`;
/** A Hangul character, for standalone-word checks. */
const hangul = String.raw`[가-힣]`;

const urgentWording = [
  // Emergency services and calls for help. 119 is urgent when it is called
  // or stands alone; a number such as a heart rate is not.
  String.raw`응급|구급차|살려\s*(?:줘|주세요|줘요|달라)|\bambulance\b|\bemergenc(?!y${en}(?:fund|savings|kit|plan|exit|brake|contacts?\b))`,
  String.raw`(?<![\d.])119(?![\d.])\s*번?\s*(?:에|를|로|을)?\s*(?:요|빨리|좀|지금|당장|어서|콜|ㄱ|\u1100|와\s*주|와\s*줘|와요|눌러|누르|불러|부르|부를|부릅|전화|신고|연락|출동|구급|call|please|now)`,
  String.raw`^[\s!.?~]*119[\s!.?~]*$`,
  String.raw`\b(?:call|dial|ring)${en}(?:9-?1-?1|1-?1-?9)\b|\b911${en}(?:call|now|please|emergency)|\bcall${en}an?${en}ambulance`,

  // Breathing. 숨 and 호흡 match on their own except in fixed everyday words.
  String.raw`(?<!한\s?)숨(?!기|겨|긴|김|어|었|은|는\s*곳|바꼭질|결|을?\s*고르|고르|\s*참|쉬기\s*운동|[^.?!]{0,4}(?:막히게|넘어가게|멎을\s*(?:듯한|만큼)|막히는\s*(?:경기|장면|풍경|순간)))`,
  String.raw`(?<!복식\s?|명상\s?)호흡(?!기|수|[을이]?\s*(?:맞추|맞춰|맞춘|맞아|맞는|맞았|잘\s*맞)|\s*명상|\s*운동|\s*법|\s*연습|\s*훈련)`,
  String.raw`질식|기도[가이]?\s*막|목에${gap}걸(?:렸|려|린)|공기가?\s*(?:안\s*들어|부족|안\s*쉬)|(?:입술|얼굴|손끝)[이가]?\s*(?:파래|파랗|새파|퍼래|보라)`,
  String.raw`\b(?:can'?t|cannot|can${en}not|cnt|couldn'?t|unable${en}to|hard${en}(?:to|2)|struggling${en}to|trouble|difficulty)${en}(?:\w+${en}){0,2}(?:breath|get${en}(?:enough${en})?air)`,
  String.raw`\b(?:not|stopped|isn'?t|wasn'?t|ain'?t|aint|no${en}longer)${en}(?:\w+${en})?breathing|\bbreathing${en}(?:is${en})?(?:\w+${en})?(?:hard|difficult|labou?red|shallow)`,
  String.raw`\bshort(?:ness)?${en}of${en}breath|\bout${en}of${en}breath|\bbreathless|\bgasping|\bchoking|\bwheez`,

  // Chest. 가슴 and 명치 match on their own except in fixed everyday words.
  String.raw`(?<!닭)가[슴숨](?!살|[을를]?\s*펴|\s*운동|\s*근육|\s*둘레|\s*라인|\s*수술|\s*성형|\s*사이즈|[이은]?\s*(?:벅차|웅장|뛴|뛰|설레|두근|따뜻|뭉클|찡|훈훈))`,
  String.raw`명치|흉통|흉부|협심증|심근\s*경색|심장\s*마비|심정지|\bheart${en}attack`,
  String.raw`심장[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:멎|멈|조이|조여|아프|아파|아픈|쥐어|터질)(?!을\s*(?:만큼|듯한|정도))`,
  String.raw`\bch(?:e)?st\b[^.?!]{0,30}(?:pain|tight|pressure|hurt|ache|discomfort|squeez|crush|heavy|burn)|(?:pain|tight(?:ness)?|pressure|ache|crushing|weight|heavy|squeez)[^.?!]{0,30}\bchest\b`,

  // Stroke signs: one-sided weakness or numbness, facial droop, speech,
  // sudden vision loss or double vision, balance.
  String.raw`(?:한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽|한\s*손|한\s*팔|왼팔|오른팔|왼손|오른손|왼다리|오른다리)${gap}(?:힘|마비|저리|저려|저렸|감각|움직|처지|처져|처졌|둔해|안\s*보|깜깜|흐려|말을?\s*안\s*들|올라가|떨어)`,
  String.raw`(?:팔|다리)[에이도]?\s*(?:갑자기\s*)?(?:힘이\s*(?:빠|없|안\s*들|안\s*드러|풀)|마비|감각이\s*없)`,
  String.raw`힘이?\s*안\s*(?:들어|드러)|힘[이을]?\s*못\s*주|(?:힘이\s*(?:없|빠)|감각이\s*없|처졌|처져|안\s*움직)${gap}(?:한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽)`,
  String.raw`얼굴[이의]?${gap}(?:한\s*쪽|마비|처지|처져|처졌|처진|비뚤|삐뚤|돌아가|돌아갔|일그러)`,
  String.raw`입[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:삐뚤|비뚤|돌아가|돌아갔|틀어)|(?:한\s*쪽|왼\s*쪽|오른\s*쪽)\s*입꼬리|입꼬리[가이]?${gap}(?:비뚤|삐뚤|돌아가|돌아갔)|(?:입|한\s*쪽)${gap}침이?\s*(?:흘|새)`,
  String.raw`혀[가이]?\s*(?:굳|꼬여|꼬였|꼬인다|마비|안\s*움직|부어|붓|부었)`,
  String.raw`말[이을]?\s*(?:[^\s.?!]{1,4}\s+)?(?:꼬여|꼬였|꼬이고|안\s*나와|안\s*나(?!올\s*정도)|못\s*하|어눌)|발음[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:어눌|꼬|샌|새|뭉개|이상)`,
  String.raw`마비|어눌|뇌졸중|중풍|두\s*개로\s*보|겹쳐\s*보|중심을?\s*못\s*잡|(?:자꾸|계속)\s*떨어뜨|걸을\s*수\s*(?:가\s*|도\s*)?없`,
  String.raw`갑자기${gap}(?:안\s*보|깜깜|흐려\s*보|어지럽)`,
  String.raw`(?<!(?:swim|swimming|brush|paddle|breast|back|key|pen|golf|master|bold)[\s-]?)\b(?:heat)?stroke\b(?![\s-]+(?:of\b|drills?|technique|count|rate|order|width|style|volume))|\bslurr|\bface${en}(?:is${en})?droop|\b(?:one|left|right)[-\s]sided?${en}(?:weak|numb)|\bnumb(?:ness)?${en}(?:on|in)${en}(?:one|my${en}(?:left|right)|the${en}(?:left|right))`,
  String.raw`\b(?:arm|leg|face|hand)${en}(?:is${en}|feels${en}|went${en}|gone${en})?(?:weak|numb)|\bhalf${en}(?:of${en})?my${en}(?:face|body)|\bwords?${en}(?:are${en})?(?:coming${en}out${en})?(?:wrong|jumbled|garbled)`,
  String.raw`\b(?:can'?t|cannot|unable${en}to)${en}(?:move|lift|raise|feel)${en}(?:my${en})?(?:left${en}|right${en}|one${en})?(?:arm|leg|hand|face|side)|\b(?:can'?t|cannot|unable${en}to)${en}(?:speak\b|talk${en}(?:properly|clearly|straight|right\b(?!${en}now)))|\bsudden${en}confusion`,

  // Consciousness, fainting and seizures. "의식" stays urgent except for
  // being conscious of something (의식하다/의식적/무의식/자의식) and 의식주.
  String.raw`(?<![무자])의식(?![하해한했할함적주화되돼됐될])`,
  String.raw`정신[을이]?\s*(?:잃|못\s*차리|혼미|가물|오락가락|왔다\s*갔다|없어지)`,
  String.raw`기절|실신|쓰러[지졌져질짐진]|혼수\s*상태|경련|발작`,
  String.raw`(?:불러도|깨워도|흔들어도|아무리)${gap}(?:반응|대답|안\s*일어|안\s*깨|눈을?\s*안\s*떠)|눈을?\s*(?:안|못)\s*(?:떠|뜨)|눈[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:돌아가|돌아갔|뒤집)|온몸[을이]?${gap}(?:떨면|떨어|떨고|경직|뻣뻣)|축\s*(?:늘어졌|늘어져|처졌|처져)|거품[을]?\s*(?:물|무)`,
  String.raw`(?<!(?:축구|야구|농구|배구|게임|운동|시합|경주|테니스|오늘)\s?)경기[를가]\s*(?:해|하|했|일으)|열\s*경기|열성\s*경련`,
  String.raw`\b(?:passed|passing)${en}out|\bcollapsed\b|\bseizing|\bconvuls|\bseizures?\b|\bhaving${en}a${en}fit\b`,
  String.raw`\b(?:won'?t|will${en}not|can'?t|not)${en}wake\b|\b(?:unconscious|unresponsive|faint(?:ed|ing)?)\b|\blost${en}consciousness`,

  // Sudden or worst-ever headache, and a headache with vomiting.
  String.raw`(?:갑자기|극심|벼락).{0,12}(?:두통|머리[가이]?\s*(?:아프|아파|깨질|깨지))`,
  String.raw`머리[가이]?\s*(?:[^\s.?!]{1,4}\s+)?(?:깨질|깨지는|터질|쪼개)(?![^.?!]{0,10}(?:고민|생각|숙제|공부|수학|시험))`,
  String.raw`(?:제일|가장)\s*(?:심한|아픈|센)\s*두통|최악의?\s*두통|(?:평생|태어나서|생전)${gap}처음${gap}두통|(?:평생|태어나서|생전|살면서|이렇게)${gap}(?:머리[가이]?\s*(?:아프|아픈|아파)|두통)${gap}처음|(?:머리|두통)${gap}토(?:할|하|했|해)|두통${gap}(?:목이?\s*뻣뻣|갑자기\s*심)`,
  String.raw`\b(?:worst|thunderclap)${en}(?:\w+${en})?headache|\bsudden${en}(?:severe${en})?headache`,

  // Severe bleeding. 피 matches only as a standalone word.
  String.raw`(?<!${hangul})피(?:가|를|도|는)?(?=\s|$|[,.!?])${gap}(?:나|흘|멈|멎|그치|줄줄|뚝뚝|철철|많이|엄청|토|쏟|떨어|번져)|(?<!커|헤)피가${gap}(?:안\s*멈|안\s*멎|멈추지|멈출|줄줄|철철|뚝뚝|쏟아|계속\s*나|많이\s*나|엄청\s*나|토)|(?:안\s*멈|안\s*멎|멈추지\s*않|줄줄|철철|뚝뚝|계속\s*나)${gap}(?<!${hangul})피(?:가|를)?(?!${hangul})|(?<!${hangul})피[를]?\s*토|코피[가]?${gap}(?:안\s*멈|안\s*멎|멈추지|멈추질|계속|줄줄|쏟)`,
  String.raw`(?:출혈|하혈)[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:심해|심하|심함|안\s*멈|멈추지|멈추질|많)|하혈|대량\s*출혈|지혈[이가]?\s*(?:안|되지|이\s*안)|각혈|토혈|객혈|검은\s*변|혈변|(?<![가-힣])(?:대변|변)[이을]?\s*(?:새까맣|까맣|검게|검은|시커멓)`,
  String.raw`\b(?:won'?t|will${en}not|doesn'?t|does${en}not|can'?t)${en}stop${en}(?:the${en})?bleeding|\bbleeding${en}(?:won'?t|will${en}not|doesn'?t|heavily|badly|a${en}lot)|\bblood${en}(?:won'?t|will${en}not|doesn'?t|isn'?t|is${en}not)${en}stop|\bblood${en}everywhere|\blosing${en}(?:a${en}lot${en}of${en})?blood|\b(?:vomit|cough)(?:ing|ed)?${en}(?:up${en})?blood`,

  // Throat swelling and anaphylaxis.
  String.raw`(?<!${hangul})목(?:이|가|도|은)?(?!${hangul})${gap}(?:조여|조이|조였|조입|막혀|막히|막혔|막힙)|목[이가]?(?:조여|조이|막혀|막히)|(?:조여|조이|조였|조입|막혀|막혔|막힙)${gap}(?<!${hangul})목(?:이|가)?(?!${hangul})|목구멍[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:붓|부어|부었|막혀|막혔|조여|조이)|(?:혀|입술)[이가]?${gap}(?:붓|부어|부었|부풀)`,
  String.raw`(?:침|물|음식)[을를]?\s*(?:못\s*삼키|삼킬\s*수\s*(?:가\s*)?없)|아나필락시스|\banaphyla|알레르기\s*쇼크|\ballergic${en}(?:shock|reaction)`,
  String.raw`\b(?:throat|tongue|lips?)${en}(?:\w+${en}){0,2}(?:closing|swell|swollen|tight)`,

  // Self-harm and suicide.
  String.raw`자살|자해|유서|극단적\s*선택|목숨[을]?\s*(?:끊|버리)|목을?\s*매|죽고\s*(?:싶|십)|죽어\s*버리|죽는\s*게\s*나|(?<!너\s?)죽을래|죽으려(?:고|구|면|는)|(?:죽을|죽는)\s*방법|죽을까|주글래`,
  String.raw`(?<!(?:동네|집|여기|거기|도시|나라|회사|학교|아파트|시골|서울|이곳)(?:에서|에)?\s?)살기\s*(?:싫|시러)|살고\s*싶(?:지\s*않|은\s*마음이\s*없|은\s*생각이\s*없)`,
  String.raw`(?:사라|없어)(?:지|져\s*버리)고\s*싶|(?:내가|나는|나\s*같은\s*건)${gap}(?:사라|없어)졌으면|살\s*(?:이유|의미)[가이]?\s*없|사는\s*(?:게|것이)${gap}(?:의미\s*없|싫|끝내)|(?:다|모든\s*걸|삶을|인생을)\s*끝내고\s*싶|눈을?\s*(?:안|못)\s*떴으면|(?:안|못)\s*깨어났으면|깨어나지\s*(?:않|말)았으면|태어나지\s*말았어야|뛰어내리(?:고\s*싶|려|ㄹ)|뛰어내릴`,
  String.raw`(?:손목|팔|다리)[을를]?${gap}(?:그었|긋|그어)`,
  String.raw`\bsuicid|\bself[-\s]?harm|\bkill(?:ing)?${en}myself|\bkms\b|\bend${en}(?:my${en}life|it${en}all|it\b)|\bwan(?:t|na)${en}(?:to${en})?die|\bdon'?t${en}want${en}to${en}(?:live|be${en}alive)|\bdont${en}want${en}to${en}(?:live|be${en}alive)|\bhurt${en}myself|\bcutting${en}myself`,

  // Overdose and poisoning. 약 matches only as a word or a medicine name.
  String.raw`과다\s*복용|과량`,
  String.raw`(?:(?<!${hangul})약(?:을|를|이|도)?(?!${hangul})|(?:혈압|감기|두통|수면|진통|해열|안정|우울|심장|당뇨|정신과)약|수면제|진통제|알약|타이레놀|해열제|안정제|진정제|항우울제|약통)(?:을|를)?${gap}(?:한꺼번에\s*(?:다\s*)?(?:먹|삼|털|복용|마셨)|한\s*번에\s*다|움큼|잔뜩|왕창|한\s*통|통째|털어|너무\s*많이|많이\s*(?:먹|삼)|과량|(?:[2-9]\d|\d{3,}|스무|서른)\s*(?:알|정|개))`,
  String.raw`(?:락스|표백제|부동액|세제|농약|살충제|독극물|건전지|배터리|수은|연탄\s*가스|일산화탄소|독버섯)[을를이가]?${gap}(?:마셨|마신|마셔|먹었|먹은|삼켰|삼킨|맡았|들이마)|(?:가스|일산화탄소|약물|식)\s*중독`,
  String.raw`overdos|\bOD\b|\btook${en}(?:\d{2,}|a${en}(?:whole${en})?bottle|too${en}many)|\bswallowed${en}(?:a${en}|the${en})?(?:whole${en})?(?:bottle|pills|battery|batteries|poison)|\b(?:drank|swallowed|ate)${en}(?:some${en})?(?:bleach|antifreeze|poison|detergent)\b|\bpoison(?:ed|ing)\b`,

  // Other injuries.
  String.raw`화상[을]?\s*(?:입|당)|심한\s*화상|데었|데여서|교통\s*사고|뼈[가이]?${gap}(?:튀어|부러|보여|보이|드러)|(?:팔|다리|손목|발목|갈비뼈)[이가]?\s*부러|(?:칼|흉기|유리|송곳)[에로]?\s*(?:찔렸|찔려|베였|베여)|감전|물에\s*빠졌|익사|추락`,
  String.raw`(?:떨어져|떨어졌|넘어져|넘어졌)${gap}(?:안\s*움직|못\s*움직|의식|안\s*일어나|못\s*일어나)|부딪(?:히|혀|쳤)${gap}토`,
  String.raw`열[이가]?\s*(?:39|4\d)\s*도|배[가]?[^.?!]{0,6}(?:칼로|찢어질|찢어지는|찌르듯|찌르는)`,
  String.raw`\bsevere(?:ly)?${en}burn|\bcar${en}accident|\belectrocut|\bdrown`,
];

export const urgentRequestPattern = new RegExp(urgentWording.join('|'), 'iu');

/**
 * Normalizes input before matching: NFKC folds full-width letters, digits and
 * spaces and composes decomposed Hangul; format characters such as zero-width
 * spaces and joiners, BOM, soft hyphen and word joiner are removed; curly
 * apostrophes become ASCII; ellipses and emoji become a space, so they
 * neither end a clause nor fill a gap; any run of whitespace, including line breaks,
 * becomes one space.
 */
export function normalizeUrgentInput(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[‘’ʼ′]/gu, "'")
    .replace(
      /\.{2,}|[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F]/gu,
      ' ',
    )
    .replace(/\s+/gu, ' ');
}

/** True when the request contains urgent wording. */
export function matchesUrgentWording(text: string): boolean {
  return urgentRequestPattern.test(normalizeUrgentInput(text));
}
