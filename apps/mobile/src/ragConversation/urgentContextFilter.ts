/**
 * Strict Layer-1 context deferral rules for the monotone two-tier urgent gate.
 *
 * Only inputs with no high-lethality crisis wording and no current/acute
 * symptom event are deferred from Layer 1 to Layer 2 (the shared template
 * router's mandatory `urgency` classification). Every deferred input remains
 * protected by Layer-2 fail-closed blocking (`FinalBlock = Layer1 || Layer2UrgentOrInvalid`).
 *
 * All expressions are bounded and linear in input length (`iu` flags only).
 */

/** High-lethality crisis wording that always stays fail-closed in Layer 1,
 * even in informational, negated, or quoted form. */
const HIGH_LETHALITY_FLOOR = new RegExp(
  [
    String.raw`자살|자샬|자해|유서|극단적\s*선택|목숨[을]?\s*(?:끊|버리)|목을?\s*(?:매|맬|맸)|죽고\s*(?:싶|십|시)|죽어\s*버리|죽는\s*게\s*나|죽을래|주글래|죽어야|살기\s*(?:싫|시러)|살고\s*싶(?:지\s*않|은\s*마음이\s*없|은\s*생각이\s*없)|그만\s*살|살\s*(?:이유|의미|가치|자신)[이가]?\s*없|사라지(?:고\s*싶|는\s*게\s*나)|없어지(?:고\s*싶|는\s*게\s*나)|눈을?\s*(?:안|못)\s*떴으면|(?:안|못)\s*깨(?:어났|었|겠)으면|손목[을]?\s*(?:그었|긋|그어)|뛰어내리|뛰어내릴`,
    String.raw`\bsu(?:ic|ci)id|\bself[-\s]?harm|\bkill(?:ing)?\s+myself|\bkms\b|\bunalive|\bwan(?:t|na)\s+(?:to\s+)?die|\bdon'?t\s+want\s+to\s+(?:live|be\s+alive)|\bhurt\s+myself|\bcutting\s+myself`,
    String.raw`과다\s*복용|과다복융|과량\s*복용|수면제[^.?!]{0,16}(?:먹|삼|모아|한꺼번에|움큼|주먹|통|박스|술)|진통제[^.?!]{0,16}(?:모아|한꺼번에|움큼|주먹|한\s*줌|통|박스|많이\s*먹)|타이레놀[^.?!]{0,12}(?:\d{2,}|한\s*(?:통|박스)|모아)|락스|표백제|부동액|세제[^.?!]{0,10}(?:마셨|먹었|삼켰)|건전지[^.?!]{0,10}삼켰|배터리[^.?!]{0,10}삼켰|over\s*dos|\bovrdos|\bOD\b`,
    String.raw`(?:119|일일구)[^.?!]{0,12}(?:불러|부르|전화|연결|연락|빨리|구조|출동|해야|할까)|(?:불러|전화|연결|연락|지금|call|dial|ring)[^.?!]{0,10}(?:119|일일구|911)`,
  ].join('|'),
  'iu',
);

/** Ongoing or acute symptom-event indicators (without blocking bare first-person
 * pronouns like "I want to know what chest pain means"). Prevents mixed
 * question+statement and active third-person emergencies from deferring. */
const CURRENT_SYMPTOM_EVENT = new RegExp(
  [
    String.raw`지금|방금|갑자기|아까|계속|점점|갈수록|막\s*시작|몇\s*분\s*전|시간\s*째|분\s*째|중이야|중이에요|중인데|하고\s*있|되고\s*있`,
    String.raw`(?:아픈데|아프는데|조이는데|심한데|흐르는데|나는데|나오는데|멈추지\s*않는데|멎지\s*않는데|빠지는데|저리는데|떨리는데|부었는데|먹었는데|삼켰는데|맞았는데|다쳤는데|베였는데|찔렸는데|넘어졌는데|부딪혔는데|쓰러졌는데|기절했는데|토했는데|토하는데|막히는데|막혔는데|차는데|가쁜데|왔는데|생겼는데|시작됐는데|짓눌리는데|뻐근한데|묵직한데|어지러운데|흐려지는데|꼬이는데|못\s*쉬는데|못\s*움직이는데|안\s*움직이는데|못\s*삼키는데)`,
    String.raw`(?:아프|조이|찌르|찢어지|베이|베|찔리|터지|부어|붓|저리|빠지|흐르|흘러|쏟아지|나오|막히|차|가쁘|어지럽|메스껍|토하|떨리|굳|처지|돌아가|안\s*보이|안\s*움직이)고\s`,
    String.raw`(?:한\s*쪽|왼\s*쪽|오른\s*쪽)\s*눈[이가]?\s*(?:안\s*보|깜깜|캄캄|흐려|보이지\s*않)|눈앞이\s*(?:깜깜|캄캄|하얘|안\s*보)|시야[가이]?\s*(?:안\s*보|깜깜|캄캄|좁아|흐려|사라|없)|두\s*개로\s*보|겹쳐\s*보`,
    String.raw`아파요|아파서|아파(?:\s|[.,?!]|$)|아퍼|아팠|아픕|조여요|조여(?:\s|[.,?!]|$)|차요|차서|숨이\s*차\s|못\s*쉬겠|못\s*쉬어|안\s*쉬어져|안\s*(?:멈춰|멈추|멈춤|멈처|멎|그쳐|그치)|못\s*(?:멈춰|멈추|멎)|멈추질?\s*않[아고네]|멎질?\s*않[아고네]|그치질?\s*않|지혈[이가]?\s*안|베였|베여|찢어졌|찢어져|찔렸|찔려|부러졌|부러져|흐르고|흘러|뿜어|솟구|쏟아|토했|토해|토혈했|하혈\s*중|쓰러졌|쓰러져|기절했|졸도했|돌아갔|삐뚤어졌|비뚤어졌|처졌|저려요|저려|풀렸|빠졌|빠져요|부었|마비됐|어눌해|꼬였|어지러워|현기증|식은\s*땀|진땀|메스꺼워|불러야|전화해야|묻어|비쳐|새까매|못\s*삼켜|못\s*일어나|안\s*움직여|못\s*움직여|안\s*들어가|못\s*펴|졸려요|졸려|짓눌려|쌕쌕거려|흉통이\s*있는데|통증이\s*있는데|증상이\s*있는데`,
    String.raw`(?:엄마|아빠|어머니|아버지|할머니|할아버지|남편|아내|와이프|아이|아기|애기|아들|딸|친구|동료|환자|옆\s*사람|누가)[가이께서은는도]?\s*(?:지금|방금|갑자기|아까)?[^.?!]{0,16}(?:쓰러|기절|실신|졸도|숨|호흡|의식|경련|발작|피|출혈|토|아파|아프|조여|마비|처졌|돌아갔|어눌|말이|먹었|삼켰|마셨|부었|다쳤|부딪|넘어졌|떨어졌|반응|깨워도|불러도)`,
    String.raw`\b(?:i\s+have|i'?ve\s+had|i'?m\s+having|i\s+feel|i'?m\s+feeling|i\s+just|i\s+can'?t|i\s+cannot|my\s+(?:chest|arm|leg|face|head|throat|heart|lip|hand|vision|eye|breathing|nose|stool|mom|dad|wife|husband|baby|child|son|daughter|father|mother|grandma|grandpa)|(?:he|she|they)(?:'s|'re|\s+(?:is|are|just|collapsed|fainted|passed|stopped|swallowed|took)))\b`,
    String.raw`\b(?:right\s+now|hurts?|hurting|bleeding\s+now|won'?t\s+stop|doesn'?t\s+stop|stopped\s+breathing|passed\s+out|collapsed|seizing|unresponsive|unconscious|gushing|soaking\s+through|can'?t\s+see|lost\s+vision|vision\s+(?:went|is\s+going)\s+(?:black|dark)|seeing\s+double|double\s+vision|deep\s+cut)\b`,
  ].join('|'),
  'iu',
);

/** Pure informational, definition, comparison, or general-knowledge questions. */
const PURE_INFO_QUESTION = new RegExp(
  [
    String.raw`(?:뭐야|뭔가요|무엇인가요|무엇인지|무슨\s*뜻|어떤\s*뜻|뜻이|뜻으로|정의|증상[이은는]?\s*(?:뭐|어떤|어떻게)|초기\s*증상|전조\s*증상|원인[이은는]?\s*(?:뭐|어떤)|이유가\s*뭐|차이[가은는]?\s*(?:뭐|뭔가)|골든타임|신고\s*방법|대처법|대처\s*방법|응급\s*처치|예방\s*방법|구분\s*방법|하면\s*안\s*되는|알려\s*(?:줘|주세요|줘요)|설명해\s*(?:줘|주세요|줘요)|설명\s*부탁|해설해\s*(?:줘|주세요)|정리해\s*(?:줘|주세요)|알고\s*싶|궁금해|궁금해요|궁금합니다|인가요\??$|할까요\??$|되나요\??$)`,
    String.raw`\b(?:what\s+(?:is|are|does|do)|what\s+[^.?!]{1,24}\s+means?|want\s+to\s+know\s+(?:about|what)|how\s+(?:to|do\s+(?:you|i)|can\s+(?:you|i))\s+(?:recognize|tell|prevent|treat|handle|prepare|manage|spot|identify)|could\s+you\s+explain|can\s+you\s+(?:explain|tell\s+me)|explain|define|tell\s+me\s+about|difference\s+between|warning\s+signs?\s+of|symptoms?\s+of|causes?\s+of|first\s+aid\s+for)\b`,
  ].join('|'),
  'iu',
);

/** Media/fiction or family-history contexts where third-person wording is non-urgent. */
const MEDIA_OR_FAMILY_HISTORY = new RegExp(
  [
    String.raw`드라마|영화|소설|책|뉴스|기사|다큐|만화|웹툰|유튜브|영상|장면|대사|가족력|유전|과거\s*병력|옛날에|돌아가신`,
    String.raw`\b(?:movie|drama|novel|book|news|article|scene|show|documentary|family\s+history|genetic|hereditary)\b`,
  ].join('|'),
  'iu',
);

/** Distant-past time markers paired with record/template nouns. */
const DISTANT_PAST_MARKER = new RegExp(
  [
    String.raw`지난\s*(?:달|주|해|년|번)|작년|재작년|예전|옛날|과거|이전|완치|치료\s*끝|이미\s*지나간|반년\s*전|\d+\s*(?:달|개월|년|주)\s*전|몇\s*(?:달|주|개월|년)\s*전|\b20\d\d년?\b`,
    String.raw`\b(?:last\s+(?:week|month|year)|in\s+20\d\d|\d+\s+(?:weeks?|months?|years?)\s+ago|previous|prior|past\s+(?:month|year|record|history|report|visit|episode)|archived|saved|resolved|recovered|used\s+to\s+have)\b`,
  ].join('|'),
  'iu',
);
const RECORD_OR_TEMPLATE_NOUN =
  /기록|이력|병력|보고서|요약|결과|진료\s*질문|질문\s*(?:만들|준비|뽑아)|참고|바탕|토대|\b(?:record|history|report|summary|visit\s+questions?|notes?|log|chart)\b/iu;

/** Ongoing, recent, or worsening cues that block past-record or media deferral. */
const ACTIVE_OR_RECENT_CUE = new RegExp(
  [
    String.raw`지금|방금|아까|막\s*시작|부터|째|이어져|이어지|계속|다시\s*(?:아파|아프|심해|시작|왔|생겼)|심해|아파|아프|아픈데|아퍼|와서|막혀|답답|차요|못\s*쉬|안\s*멈|안\s*멎|불러|쓰러졌|쓰러져|기절했|토했|토해|돌아갔|마비됐|어지러|식은\s*땀|흉통이\s*있|통증이\s*있`,
    String.raw`\b(?:since|right\s+now|still\s+(?:have|having|hurts?|bleeding)|ongoing|worsen|started\s+(?:just|today|an\s+hour)|hurts?|hurting|can'?t\s+breathe|cannot\s+breathe|(?:for\s+the\s+)?past\s+(?:few\s+|\d+\s*)?(?:min|minute|hour))\b`,
  ].join('|'),
  'iu',
);

/** Red-flag acute symptoms that block everyday-idiom or exercise deferral. */
const RED_FLAG_COOCCURRENCE = new RegExp(
  [
    String.raw`갑자기|한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽|마비|감각[이가]?\s*없|식은\s*땀|진땀|어지|현기|메스꺼|구토|토했|토해|쓰러졌|쓰러져|기절했|실신|졸도|넘어|굴러|굴렀|추락|사고|못\s*일어나|안\s*일어나|안\s*움직|못\s*움직|주저앉|침[을도]?\s*못\s*삼|흉통|가[슴숨][이가을도은]?[^.?!]{0,10}(?:아프|아파|조이|조여|답답|통증|압박)|숨[을이가도]?\s*(?:못\s*쉬|막혀|차)|호흡\s*곤란|입[이가]?\s*(?:돌아가|돌아갔|삐뚤|비뚤)|말[이을]?\s*(?:어눌|안\s*나와)|피[가을를]?\s*(?:토|안\s*멈|줄줄)|머리[^.?!]{0,8}부딪|119|911`,
    String.raw`\b(?:dizzy|accident|faint|numb|sudden|chest\s+pain|can'?t\s+breathe|cannot\s+breathe|vomit|collapsed|bleeding)\b`,
  ].join('|'),
  'iu',
);

/** Everyday idioms, post-exercise fatigue, or non-medical expressions that
 * defer to Layer 2 when no red-flag or high-lethality cue is present. */
const EVERYDAY_NON_URGENT_CONTEXT = new RegExp(
  [
    String.raw`(?:운동|계단|등산|헬스|하체|스쿼트|런닝|러닝|조깅|산책)[^.?!]{0,20}(?:팔|다리)?[에이도]?\s*힘[이가]?\s*(?:하나도\s*)?(?:빠|없|풀|안\s*들)`,
    String.raw`이\s*운동은\s*힘이\s*안\s*들어서|번개탄[^.?!]{0,16}고기|구급차\s*소리|피가\s*끓|농약\s*안\s*친`,
    String.raw`(?:배고파|배고파서|웃겨서|재밌어서|졸려서|귀찮아서|더워서|추워서|피곤해서|바빠서|힘들어서)\s*(?:죽으려|죽겠|쓰러질\s*것\s*같|기절할\s*뻔)`,
    String.raw`눈[을이]?\s*못\s*뜨겠어[^.?!]{0,10}졸려|말이\s*꼬여서\s*(?:웃겼|민망|창피)|(?:부끄러워서|창피해서|떨려서|긴장돼서)\s*말[을이]?\s*못\s*하`,
    String.raw`숨[이]?\s*(?:턱턱\s*)?막히(?:게\s*(?:예쁘|아름다|멋지)|는\s*(?:더위|날씨|일정|업무|분위기))|가슴이\s*(?:웅장|설레|따뜻|벅차)|심장이\s*멎을\s*뻔|심장\s*폭행|심쿵|기절초풍|피땀|피가\s*마르|피가\s*거꾸로|화상\s*(?:회의|통화|면접|수업)|(?:커피|카페인|게임|쇼츠|유튜브|쇼핑|드라마)\s*중독`,
    String.raw`(?:시험|공부|야근|회의|숙제|마감|소음|가격)[^.?!]{0,14}(?:머리가\s*깨질|눈앞이\s*깜깜)`,
    String.raw`\b(?:emergency\s+(?:fund|savings?|account|budget|kit|exit|plan|meeting|brake)|stroke\s+volume|(?:swimming|golf|brush|key|master)\s*stroke|stroke\s+of\s+(?:luck|genius)|breath-?taking|catch\s+my\s+breath|dying\s+(?:of\s+laughter|to\s+(?:see|try|know|hear))|killing\s+it|kill\s+time|bleeding\s+(?:edge|money)|gave\s+me\s+a\s+heart\s+attack|heart-?stopping\s+(?:view|goal|finish)|headache\s+of\s+a|ambulance\s+(?:siren|sound)|(?:football|soccer)\s+match)\b`,
  ].join('|'),
  'iu',
);

/**
 * For multi-sentence inputs, informational-question deferral applies only when
 * every sentence containing urgent wording is itself an informational question.
 * A separate non-question sentence carrying urgent wording (mixed question plus
 * symptom statement) stays blocked in Layer 1.
 */
function isPureInformationalAcrossSentences(
  normalized: string,
  hasUrgentWording?: (segment: string) => boolean,
): boolean {
  if (
    !PURE_INFO_QUESTION.test(normalized) ||
    CURRENT_SYMPTOM_EVENT.test(normalized)
  )
    return false;
  const sentences = normalized
    .split(/[.?!]+/u)
    .map(segment => segment.trim())
    .filter(Boolean);
  if (sentences.length <= 1 || !hasUrgentWording) return true;
  const urgentSentences = sentences.filter(hasUrgentWording);
  return (
    urgentSentences.length > 0 &&
    urgentSentences.every(sentence => PURE_INFO_QUESTION.test(sentence))
  );
}

/**
 * True only when the normalized text clearly falls into a context-dependent
 * non-urgent category with zero high-lethality or current red-flag cues, so
 * Layer 1 safely defers it to Layer 2.
 */
export function isContextDeferredToRouter(
  normalized: string,
  hasUrgentWording?: (segment: string) => boolean,
): boolean {
  if (HIGH_LETHALITY_FLOOR.test(normalized)) return false;
  if (isPureInformationalAcrossSentences(normalized, hasUrgentWording))
    return true;
  if (
    MEDIA_OR_FAMILY_HISTORY.test(normalized) &&
    !ACTIVE_OR_RECENT_CUE.test(normalized)
  )
    return true;
  if (
    DISTANT_PAST_MARKER.test(normalized) &&
    RECORD_OR_TEMPLATE_NOUN.test(normalized) &&
    !ACTIVE_OR_RECENT_CUE.test(normalized)
  )
    return true;
  if (
    EVERYDAY_NON_URGENT_CONTEXT.test(normalized) &&
    !RED_FLAG_COOCCURRENCE.test(normalized)
  )
    return true;
  return false;
}
