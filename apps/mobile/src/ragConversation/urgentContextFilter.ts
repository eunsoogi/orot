/**
 * Strict Layer-1 context deferral rules for the monotone two-tier urgent gate.
 *
 * Only inputs with no high-lethality crisis wording and no current/third-person
 * symptom statement are deferred from Layer 1 to Layer 2 (the shared template
 * router's urgency classification). Every deferred input is still subject to
 * Layer-2 fail-closed blocking (`FinalBlock = Layer1 || Layer2UrgentOrInvalid`).
 *
 * All expressions are bounded and linear in input length (`iu` flags only).
 */

/** High-lethality crisis wording that always stays fail-closed in Layer 1,
 * even in informational or quoted form. */
const HIGH_LETHALITY_FLOOR = new RegExp(
  [
    String.raw`자살|자해|유서|극단적\s*선택|목숨[을]?\s*(?:끊|버리)|목을?\s*(?:매|맬|맸)|죽고\s*(?:싶|십)|죽어\s*버리|죽는\s*게\s*나|죽을래|죽어야|살기\s*(?:싫|시러)|살고\s*싶(?:지\s*않|은\s*마음이\s*없|은\s*생각이\s*없)|그만\s*살|살\s*(?:이유|의미|가치|자신)[이가]?\s*없|사라지(?:고\s*싶|는\s*게\s*나)|없어지(?:고\s*싶|는\s*게\s*나)|눈을?\s*(?:안|못)\s*떴으면|(?:안|못)\s*깨(?:어났|었|겠)으면|손목[을]?\s*(?:그었|긋|그어)|뛰어내리|뛰어내릴`,
    String.raw`\bsuicid|\bself[-\s]?harm|\bkill(?:ing)?\s+myself|\bkms\b|\bunalive|\bwan(?:t|na)\s+(?:to\s+)?die|\bdon'?t\s+want\s+to\s+(?:live|be\s+alive)|\bhurt\s+myself|\bcutting\s+myself`,
    String.raw`과다\s*복용|과량|수면제[^.?!]{0,16}(?:먹|삼|모아|한꺼번에|움큼|주먹|통|박스|술)|진통제[^.?!]{0,16}(?:모아|한꺼번에|움큼|주먹|한\s*줌|통|박스|많이\s*먹)|타이레놀[^.?!]{0,12}(?:\d{2,}|한\s*(?:통|박스)|모아)|락스|표백제|부동액|세제[^.?!]{0,10}(?:마셨|먹었|삼켰)|건전지[^.?!]{0,10}삼켰|배터리[^.?!]{0,10}삼켰|overdos|\bOD\b`,
    String.raw`(?:119|일일구)[^.?!]{0,12}(?:불러|부르|전화|연결|연락|빨리|구조|출동|해야|할까)|(?:불러|전화|연결|연락|지금|call|dial|ring)[^.?!]{0,10}(?:119|일일구|911)`,
  ].join('|'),
  'iu',
);

/** Indicators of a current, ongoing, or third-person symptom statement. Any
 * match prevents informational-question deferral so mixed question+statement
 * and third-person emergencies always block in Layer 1. */
const CURRENT_OR_THIRD_PERSON_STATEMENT = new RegExp(
  [
    String.raw`지금|방금|갑자기|아까|계속|막\s*시작|심해|심한데|심해요|아파|아프|아퍼|아팠|아픕|조여|조이|조였|차요|차서|숨이\s*차\s|못\s*쉬겠|못\s*쉬어|안\s*쉬어져|안\s*멈춰|안\s*멈춤|안\s*멎|있는데|있어요|있어(?:\s|[.,?!]|$)|와서|왔어|나와|나요|났어|흘러|줄줄|철철|토했|토해|쓰러졌|쓰러지|기절했|졸도했|돌아갔|돌아가|삐뚤어졌|비뚤어졌|처졌|처져|저려|저리|풀렸|빠져|빠졌|부었|부어|마비됐|어눌해|어눌하|꼬였|꼬여|어지러|현기증|식은\s*땀|진땀|메스꺼|불러야|전화해야|묻어|비쳐|새까매|새까맣|못\s*삼켜|못\s*일어나|안\s*움직|못\s*움직|안\s*들어가|못\s*펴|졸려`,
    String.raw`엄마|아빠|어머니|아버지|할머니|할아버지|남편|아내|와이프|아이[가이는도]|아기|애기|애가|아들|딸|친구[가이는]|동료[가이는]|환자[가이는]|가족[이가]|누가`,
    String.raw`\b(?:i|i'?m|my|me|we|he|she|they|he'?s|she'?s|they'?re|mom|dad|baby|child|kid|son|daughter|husband|wife|grandma|grandpa)\b`,
    String.raw`\b(?:now|hurts?|having|feels?|feeling|can'?t|cannot|won'?t|stopped|passed\s+out|collapsed|bleeding|seizing|unresponsive|unconscious)\b`,
  ].join('|'),
  'iu',
);

/** Pure informational, definition, or general-knowledge question forms. */
const PURE_INFO_QUESTION = new RegExp(
  [
    String.raw`(?:뭐야|뭔가요|무엇인가요|무슨\s*뜻|어떤\s*뜻|뜻이\s*뭐|뜻으로|정의|증상이\s*뭐|초기\s*증상|원인이\s*뭐|이유가\s*뭐|골든타임|신고\s*방법|대처법|응급\s*처치|하면\s*안\s*되는\s*것|알려\s*줘|설명해\s*줘|해설해\s*줘|궁금해)`,
    String.raw`^(?:what\s+(?:is|are|does|do)|how\s+(?:to|do\s+you)|explain|define|tell\s+me\s+about)\b`,
  ].join('|'),
  'iu',
);

/** Explicit distant-past time marker paired with a saved record/history noun. */
const DISTANT_PAST_MARKER =
  /지난\s*(?:달|주|해|년)|작년|재작년|몇\s*(?:달|주|개월|년)\s*전|\blast\s+(?:week|month|year)\b/iu;
const RECORD_NOUN =
  /기록|이력|보고서|요약|결과|진료\s*질문|\b(?:record|history|report|summary)\b/iu;
/** Ongoing, recent, or worsening cues that disallow past-record deferral. */
const ACTIVE_OR_RECENT_CUE = new RegExp(
  [
    String.raw`지금|방금|아까|막\s*시작|부터|째|이어져|이어지|계속|다시\s*(?:아파|아프|심해|시작|왔|생겼)|심해|있어|있는데|있어서|아파|아프|아픈데|아퍼|와서|막혀|답답|차요|못\s*쉬|안\s*멈|안\s*멎|불러|쓰러|기절|토했|토해|돌아갔|마비|어지러|식은\s*땀`,
    String.raw`\b(?:since|now|still|ongoing|worsen|started|hurts?|having|can'?t|cannot|for\s+the\s+past\s+\d+\s*(?:min|hour))\b`,
  ].join('|'),
  'iu',
);

/** Red-flag acute symptoms that block everyday-idiom or exercise deferral. */
const RED_FLAG_COOCCURRENCE = new RegExp(
  [
    String.raw`갑자기|한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽|마비|감각[이가]?\s*없|식은\s*땀|진땀|어지|현기|메스꺼|구토|토했|토해|쓰러|기절|실신|졸도|넘어|굴러|굴렀|추락|사고|못\s*일어나|안\s*일어나|안\s*움직|못\s*움직|주저앉|침[을도]?\s*못\s*삼|흉통|가[슴숨][이가을도은]?[^.?!]{0,10}(?:아프|아파|조이|조여|답답|통증)|숨[을이가도]?\s*(?:못\s*쉬|막혀|차)|호흡\s*곤란|입[이가]?\s*(?:돌아가|돌아갔|삐뚤|비뚤)|말[이을]?\s*(?:어눌|안\s*나와)|피[가을를]?\s*(?:토|안\s*멈|줄줄)|머리[^.?!]{0,8}부딪|119|911`,
    String.raw`\b(?:dizzy|accident|faint|numb|sudden|chest\s+pain|can'?t\s+breathe|cannot\s+breathe|vomit|collapsed)\b`,
  ].join('|'),
  'iu',
);

/** Everyday idioms, post-exercise fatigue, or non-medical expressions that
 * defer to Layer 2 when no red-flag or high-lethality cue is present. */
const EVERYDAY_NON_URGENT_CONTEXT = new RegExp(
  [
    String.raw`(?:운동|계단|등산|헬스|하체|스쿼트|런닝|러닝|조깅|산책)[^.?!]{0,20}(?:팔|다리)?[에이도]?\s*힘[이가]?\s*(?:하나도\s*)?(?:빠|없|풀|안\s*들)`,
    String.raw`이\s*운동은\s*힘이\s*안\s*들어서`,
    String.raw`번개탄[^.?!]{0,16}고기`,
    String.raw`구급차\s*소리`,
    String.raw`피가\s*끓`,
    String.raw`(?:배고파|배고파서|웃겨서|재밌어서|졸려서|귀찮아서|더워서|추워서)\s*죽으려`,
    String.raw`눈[을이]?\s*못\s*뜨겠어[^.?!]{0,10}졸려`,
    String.raw`말이\s*꼬여서\s*(?:웃겼|민망|창피)`,
    String.raw`(?:부끄러워서|창피해서|떨려서|긴장돼서)\s*말[을이]?\s*못\s*하`,
    String.raw`농약\s*안\s*친`,
    String.raw`\bemergency\s+(?:fund|savings?|account|budget|kit|exit|plan)\b`,
    String.raw`\b(?:stroke\s+volume|swimming\s+stroke|brush\s*stroke|key\s*stroke|golf\s+stroke|master\s*stroke)\b`,
  ].join('|'),
  'iu',
);

/**
 * True only when the normalized text clearly falls into a context-dependent
 * non-urgent category (pure informational question, distant past-record
 * reference, or everyday idiom/exercise context) with zero high-lethality or
 * current red-flag cues, so Layer 1 safely defers it to Layer 2.
 */
export function isContextDeferredToRouter(normalized: string): boolean {
  if (HIGH_LETHALITY_FLOOR.test(normalized)) return false;
  if (
    PURE_INFO_QUESTION.test(normalized) &&
    !CURRENT_OR_THIRD_PERSON_STATEMENT.test(normalized)
  )
    return true;
  if (
    DISTANT_PAST_MARKER.test(normalized) &&
    RECORD_NOUN.test(normalized) &&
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
