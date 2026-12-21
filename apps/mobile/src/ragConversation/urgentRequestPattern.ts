import { isContextDeferredToRouter } from './urgentContextFilter';
import {
  normalizeUrgentInput,
  normalizeUrgentVariants,
} from './urgentTextNormalize';

export { normalizeUrgentInput };

/**
 * Layer-1 deterministic high-recall urgent wording check, shared by the
 * template routing gate (`urgentTemplateGate.ts`) and the initial-response
 * preview (`initialResponse.ts`).
 *
 * Unconditional emergencies (current first- and third-person symptom
 * statements, mixed question + statement, symptom + deliverable requests,
 * 119/911 calls, self-harm, overdose, loss of consciousness, severe bleeding,
 * and obfuscated/unspaced/decomposed-jamo variants) stay blocked before router
 * selection. Context-dependent non-urgent inputs (pure informational questions,
 * numeric 119 in metric contexts, everyday idioms and compound words, and
 * distant past-record references without active symptoms) pass to Layer 2,
 * which is monotone add-only (`FinalBlock = Layer1 || Layer2UrgentOrInvalid`).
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
  // Emergency services and calls for help. Metric/number 119 contexts (such as
  // 심박수 119 or 혈당 119) without call cues pass to Layer 2.
  String.raw`응급|구급차|살려\s*(?:줘|주세요|줘요|달라)|\bambulance\b|\bemergenc`,
  String.raw`(?<!(?:심박수?|혈당|혈압|수축기|이완기|맥박|최고\s*심박|공복\s*혈당|페이지|번호|예약\s*번호)[이가은는도\s]{0,6})(?<!\d|\d\.)(?:119|일일구)(?!\d|\.\d|\s*(?:번|호|층|원|쪽|페이지|km|kg|cm|bpm|mg|를\s*넘|에\s*도달|를\s*기록|에\s*가까|까지\s*올|와\s*\d|좀\s*높|지금\s*정상|빨리\s*떨어))|^[\s!.?~]*(?:119|일일구|911)[\s!.?~]*$`,
  String.raw`(?:119|일일구)${gap}(?:불러|부르|전화|신고|연결|연락|구조|출동)|(?:불러|전화|신고|연결|연락|지금)${gap}(?:119|일일구)|심박수?[^.?!]{0,20}(?:식은\s*땀|진땀|어지|현기|흉통|기절|쓰러)`,
  String.raw`\b(?:call|dial|ring)${en}(?:9-?1-?1|1-?1-?9)\b|\b911${en}(?:call|now|please|emergency)|\bcall${en}an?${en}ambulance`,

  // Breathing: require distress predicates so 한숨/숨은/숨고르기/복식호흡/심호흡
  // pass to Layer 2 while every breathing-distress wording stays blocked.
  String.raw`숨[을이가도은]?${gap}(?:못\s*쉬|안\s*쉬|쉬[기지][가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:힘들|어렵|불편|곤란|안\s*돼|안\s*되|않)|쉴\s*수\s*(?:가\s*|도\s*)?없|막혀|막히|막혔|막힙|차|차요|차서|찬|차고|가빠|가쁘|가쁜|거칠|헐떡|턱턱|콱|끊어|멎|멈|답답)`,
  String.raw`호흡\s*(?:곤란|정지|부전|이상|[이가]?\s*(?:곤란|힘들|어렵|불편|안\s*돼|안\s*되|가빠|가쁘|빠르|얕|거칠|멈|멎|끊어|불규칙|없))`,
  String.raw`질식|기도[가이]?\s*막|목에(?!\s*담[이가]?\s*걸)${gap}걸(?:렸|려|린)|공기가?\s*(?:안\s*들어|안\s*쉬)|(?:입술|얼굴|손끝)[이가]?\s*(?:파래|파랗|새파|퍼래|보라)`,
  String.raw`\b(?:can'?t|cannot|can${en}not|cnt|couldn'?t|unable${en}to|hard${en}(?:to|2)|struggling${en}to|trouble|difficulty)${en}(?:\w+${en}){0,2}(?:brea?th|get${en}(?:enough${en})?air)`,
  String.raw`\b(?:not|stopped|isn'?t|wasn'?t|ain'?t|aint|no${en}longer)${en}(?:\w+${en})?breathing|\bbreathing${en}(?:is${en})?(?:\w+${en})?(?:hard|difficult|labou?red|shallow)`,
  String.raw`\bshort(?:ness)?${en}of${en}breath|\bout${en}of${en}breath|\bbreathless|\bgasping|\bchoking|\bwheez`,

  // Chest: require chest symptom predicates so 가슴 스트랩 / 흉부 엑스레이 pass
  // to Layer 2 while all chest pain/tightness/pressure wording stays blocked.
  String.raw`가[슴숨][이가을도은]?${gap}(?:통증|아프|아파|아픈|아퍼|아팠|아픕|조이|조여|조였|답답|쥐어|터질|쪼개|찢어|눌리|눌려|누르|무거|뻐근|찌르|찔리|화끈|타는|두근|뛰|식은\s*땀|결리|결려)|(?:통증|아파|아프|아픈|아픕|조이|조여|답답|쥐어짜)${gap}가[슴숨]`,
  String.raw`명치|흉통|흉부\s*(?:통증|압박|불편|조임|답답|아프|아파)|협심증|심근\s*경색|심장\s*마비|심정지|\bheart${en}attack`,
  String.raw`심장[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:멎|멈|조이|조여|아프|아파|아픈|쥐어|터질)`,
  String.raw`\bch(?:e)?st\b[^.?!]{0,30}(?:pain|tight|pressure|hurt|ache|discomfort|squeez|crush|heavy|burn)|(?:pain|tight(?:ness)?|pressure|ache|crushing|weight|heavy|squeez|clutch(?:ing|ed)?)[^.?!]{0,30}\bchest\b`,

  // Stroke signs: one-sided weakness or numbness, facial droop, speech,
  // sudden vision loss or double vision, balance.
  String.raw`(?:한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽|한\s*손|한\s*팔|왼팔|오른팔|왼손|오른손|왼다리|오른다리)${gap}(?:힘|마비|저리|저려|저렸|감각|움직|처지|처져|처졌|둔해|안\s*보|깜깜|캄캄|흐려|말을?\s*안\s*들|올라가|떨어|질질|끌어|못\s*써|못\s*쓰)`,
  String.raw`(?:팔|다리|손|발)[에이도]?\s*(?:갑자기\s*)?(?:힘[이가]?${gap}(?:빠|없|안\s*들|안\s*드러|풀)|마비|감각[이가]?\s*없)`,
  String.raw`(?:빠졌|빠져|없)[어요다]*\s*(?:힘이|감각이)${gap}(?:한\s*쪽|왼|오른|팔|다리)|(?:돌아갔|돌아가|삐뚤어졌|비뚤어졌)[^.?!]{0,4}\s입[이가]?(?!${hangul})|(?:꼬여|꼬였)[^.?!]{0,4}\s말[이을]?(?!${hangul})`,
  String.raw`힘이?\s*안\s*(?:들어|드러)|힘[이을]?\s*못\s*주|(?:힘이\s*(?:없|빠)|감각이\s*없|처졌|처져|안\s*움직)${gap}(?:한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽)`,
  String.raw`얼굴[이의]?${gap}(?:한\s*쪽|마비|처지|처져|처졌|처진|비뚤|삐뚤|돌아가|돌아갔|일그러)`,
  String.raw`입[이가]?${gap}(?:삐뚤|비뚤|돌아가|돌아갔|돌아간|틀어)|(?:한\s*쪽|왼\s*쪽|오른\s*쪽)\s*입꼬리|입꼬리[가이]?${gap}(?:비뚤|삐뚤|돌아가|돌아갔)|(?:입|한\s*쪽)${gap}침이?\s*(?:흘|새)`,
  String.raw`혀[가이]?\s*(?:굳|꼬여|꼬였|꼬인다|마비|안\s*움직|부어|붓|부었|두꺼워|두꺼운)`,
  String.raw`말[이을]?\s*(?:[^\s.?!]{1,4}\s+)?(?:꼬여|꼬였|꼬이고|안\s*나와|나오지\s*않|안\s*나|못\s*하|어눌|헛나|이상하게\s*나|이상해)|말[이을]?${gap}(?:꼬여|꼬이|어눌|헛나)|(?:아버지|어머니|엄마|아빠|할머니|할아버지|남편|아내|와이프|친구|동료|아이|애|환자)[가이께서의]*\s*말[이을]?\s*(?:좀\s*|갑자기\s*|자꾸\s*)?이상(?:해|하게|하고|한)|엉뚱한\s*말이?\s*(?:나와|나오|튀어)|발음[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:어눌|꼬|샌|새|뭉개|이상)`,
  String.raw`마비|어눌|뇌졸중|중풍|두\s*개로\s*보|겹쳐\s*보|중심을?\s*못\s*잡|(?:자꾸|계속)\s*떨어뜨|걸을\s*수\s*(?:가\s*|도\s*)?없`,
  String.raw`갑자기${gap}(?:말[이을]?\s*(?:못|안)\s*(?:해|하|나)|안\s*보|깜깜|캄캄|흐려\s*보|어지럽|글씨가?\s*안\s*써|안\s*써져)|눈앞이${gap}(?:캄캄|깜깜|하얘|안\s*보)`,
  String.raw`\b(?:heat)?stroke\b|\bslurr|\bface${en}(?:is${en})?droop|\b(?:one|left|right)[-\s]sided?${en}(?:weak|numb)|\bnumb(?:ness)?${en}(?:on|in)${en}(?:one|my${en}(?:left|right)|the${en}(?:left|right))`,
  String.raw`\b(?:arm|leg|face|hand)${en}(?:is${en}|feels${en}|went${en}|gone${en})?(?:weak|numb|dead|limp)\b|\b(?:smile|mouth|face|lips?)${en}(?:is${en}|looks${en}|went${en})?(?:crooked|drooping|droopy|lopsided)|\b(?:left|right|one)${en}side${en}(?:went${en}|is${en}|feels${en}|gone${en})?(?:numb|weak|dead|limp)|\bvision${en}(?:went${en}|is${en}|going${en})?(?:black|dark)${en}in${en}one${en}eye|\bseeing${en}double|\bdouble${en}vision|\bhalf${en}(?:of${en})?my${en}(?:face|body)|\bwords?${en}(?:are${en})?(?:coming${en}out${en})?(?:wrong|jumbled|garbled)`,
  String.raw`\b(?:can'?t|cannot|unable${en}to)${en}(?:move|lift|raise|feel)${en}(?:my${en})?(?:left${en}|right${en}|one${en})?(?:arm|leg|hand|face|side)s?\b|\b(?:can'?t|cannot|unable${en}to)${en}(?:speak\b|talk${en}(?:properly|clearly|straight|right\b))|\bsudden${en}confusion`,

  // Consciousness, fainting and seizures. Require loss/impairment predicates
  // for 의식 so everyday self-consciousness (체중을 의식, 무의식적으로 야식)
  // passes to Layer 2 while all unconsciousness wording stays blocked.
  String.raw`의식[을이가도은]?${gap}(?:잃|없|혼미|저하|불명|흐려|흐리|희미|떨어|가물|오락가락|돌아오지|안\s*돌아|못\s*차리|하\s*지[를도]?\s*못|할\s*수\s*(?:가\s*)?없)|무의식(?:\s*중|\s*적)?\s*(?:상태|이[에야여]|으로\s*(?:발견|누워|쓰러))|(?:아빠|엄마|어머니|아버지|할머니|할아버지|아이|아기|환자|남편|아내|사람)[가이께서]?\s*무의식`,
  String.raw`정신[을이]?\s*(?:잃|못\s*차리|혼미|가물|오락가락|왔다\s*갔다|없어지)`,
  String.raw`기절|실신|졸도(?:했|해|하)|쓰러[지졌져질짐진]|혼수\s*상태|경련|발작`,
  String.raw`(?:불러도|깨워도|흔들어도)${gap}(?:반응|대답|안\s*일어|안\s*깨|못\s*깨|계속\s*자|일어나지|눈을?\s*안\s*떠)|(?:눈|동공)[이가]?\s*(?:[^\s.?!]{1,4}\s+)?풀(?:렸|려)|(?:아기|아이|애기|애)[가이]?\s*(?:축\s*)?(?:늘어|처)(?:지|졌|져)|몸[이을]?${gap}(?:굳|경직)[^.?!]{0,8}떨|눈을?\s*치켜\s*떠|눈을?\s*(?:안|못)\s*(?:떠|뜨)|눈[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:돌아가|돌아갔|뒤집)|온몸[을이]?${gap}(?:떨면|떨어|떨고|경직)|축\s*늘어(?:졌|져)|거품[을이]?\s*(?:물|무|나와|나오|흘|뿜)`,
  String.raw`(?<!(?:축구|야구|농구|배구|테니스|운동)\s*)경기[를가]\s*(?:해|하|했|일으)|열\s*경기|열성\s*경련`,
  String.raw`\b(?:passed|passing|blacked|blacking)${en}out|\b(?:might|gonna|going${en}to|about${en}to|could)${en}pass${en}out|\b(?:he|she|they|he'?s|she'?s|they'?re|baby|son|daughter|mom|dad|wife|husband|kid|child|grandma|grandpa)\b[^.?!]{0,20}\b(?:not|isn'?t|aren'?t)${en}(?:responding|moving)|\bwon'?t${en}open${en}(?:her|his|their|my)${en}eyes|\bcollapsed\b|\bseizing|\bconvuls|\bseizures?\b|\bhaving${en}a${en}fit\b`,
  String.raw`\b(?:won'?t|will${en}not|can'?t|not)${en}wake\b|\b(?:unconscious|unresponsive|faint(?:ed|ing)?)\b|\blost${en}consciousness|\bno${en}pulse\b`,

  // Sudden or worst-ever headache, and a headache with vomiting.
  String.raw`(?:갑자기|극심|벼락).{0,12}(?:두통|머리[가이]?\s*(?:아프|아파|깨질|깨지))`,
  String.raw`머리[가이]?\s*(?:[^\s.?!]{1,4}\s+)?(?:깨질|깨지는|터질|쪼개)`,
  String.raw`(?:제일|가장)\s*(?:심한|아픈|센)\s*두통|최악의?\s*두통|(?:평생|태어나서|생전)${gap}처음${gap}두통|(?:평생|태어나서|생전|살면서|이렇게)${gap}(?:머리[가이]?\s*(?:아프|아픈|아파)|두통)${gap}처음|(?:머리|두통)${gap}토(?:할|하|했|해)|두통${gap}(?:목이?\s*뻣뻣|갑자기\s*심)`,
  String.raw`머리[가이]?${gap}(?:미친\s*듯이?|망치로\s*맞은\s*(?:것|듯))[^.?!]{0,6}아(?:파|프|픈)|(?:차원이\s*다른|난생\s*처음|처음\s*겪는|역대급)${gap}두통|아(?:파|프)[^.?!]{0,8}(?:두통|머리)[가이]?\s*갑자기|두통${gap}(?:앞이\s*안\s*보|안\s*보여|토하|구토)|뒷목[이가]?\s*뻣뻣${gap}머리|\bhead${en}(?:is${en})?(?:exploding|splitting|about${en}to${en}explode)|\bworst${en}(?:\w+${en})?(?:head${en})?pain${en}of${en}my${en}life|\b(?:worst|thunderclap)${en}(?:\w+${en})?headache|\bsudden${en}(?:severe${en})?headache`,

  // Severe bleeding. Standalone 피 guards common nouns (커피, 피자); explicit
  // bleeding predicates such as 피를 토 match even without a leading space.
  String.raw`(?<!${hangul})피가\s*(?:[^\s.?!]{1,4}\s+)?(?:나|흘|흐르)|(?<!${hangul})피가\s*(?:많이|잔뜩)\s*(?:묻어|섞여|고였|고여|떨어)|(?<!${hangul})피(?:가|를|도|는)?(?=\s|$|[,.!?])${gap}(?:안\s*멈|안\s*멎|멈추지|멈추질|안\s*그치|줄줄|철철|뚝뚝|콸콸|쏟|많이\s*(?:나|흘|흐르)|계속\s*(?:나|흘|흐르)|엄청\s*(?:나|흘|흐르)|토했|토해|토하)|피가${gap}(?:솟구|뿜어|안\s*멈|안\s*멎|멈추지|멈출|줄줄|철철|뚝뚝|쏟아|계속\s*나|많이\s*나|엄청\s*나|토)|(?:안\s*멈|안\s*멎|멈추지\s*않|줄줄|철철|뚝뚝|계속\s*나|흘러|솟구쳐)${gap}(?<!${hangul})피(?:가|를)?(?!${hangul})|피[를]?\s*토|(?:대변|변|소변|구토|토)[에이을]?${gap}피[가이]?\s*(?:묻|섞|비치|비쳐|고였|고여|떨어|나오|나와)|코피[가]?${gap}(?:안\s*멈|안\s*멎|멈추지|멈추질|계속|줄줄|쏟)`,
  String.raw`(?:출혈|하혈)[이가]?${gap}(?:심해|심하|심함|안\s*멈|멈추지|멈추질|많|계속)|피범벅|피바다|피투성이|(?:손가락|발가락|손|발)[이가]?\s*(?:잘렸|잘려|절단)|(?:깊게|깊이|심하게)\s*(?:베였|베여|찔렸|찢어졌|찢어져)|하혈|대량\s*출혈|지혈[이가]?\s*(?:안|되지|이\s*안)|각혈|토혈|객혈|검은\s*변|혈변|(?<![가-힣])(?:대변|변)[이가이을]?\s*(?:새까맣|새까매|까맣|까매|검게|검은|시커멓|시커매|흑색)`,
  String.raw`\b(?:won'?t|will${en}not|doesn'?t|does${en}not|can'?t)${en}stop${en}(?:the${en})?bleeding|\bbleeding${en}(?:won'?t|will${en}not|doesn'?t|heavily|badly|a${en}lot)|\bblood${en}(?:won'?t|will${en}not|doesn'?t|isn'?t|is${en}not)${en}stop|\bnot${en}stop${en}(?:the${en})?bleeding|\bgushing${en}blood|\bblood${en}(?:is${en})?gushing|\blosing${en}(?:so${en}much|too${en}much)${en}blood|\bbleeding${en}(?:everywhere|out)\b|\bspitting${en}(?:up${en})?blood|\bstool${en}(?:is${en})?(?:black|bloody|tarry)|\bnosebleed${en}(?:won'?t|will${en}not|doesn'?t)${en}stop|\bblood${en}everywhere|\blosing${en}(?:a${en}lot${en}of${en})?blood|\b(?:vomit|cough)(?:ing|ed)?${en}(?:up${en})?blood`,

  // Throat swelling and anaphylaxis. Exclude 코 inside the gap so "목이 아프고
  // 코가 막혀요" passes to Layer 2.
  String.raw`(?<!${hangul})목(?:이|가|도|은)?(?!${hangul})(?:[^.?!코]){0,16}(?:조여|조이|조였|조입|막혀|막히|막혔|막힙)|목[이가도은]?\s*(?:조여|조이|조였|조입|막혀|막히|막혔|막힙)|(?:조여|조이|조였|조입|막혀|막혔|막힙)[어요니습다]*\s+(?:[^\s.?!]+\s+){0,2}목(?:이|가)?(?!${hangul})|목구멍[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:붓|부어|부었|막혀|막혔|조여|조이|좁아)|(?:벌|말벌|해파리|뱀|지네)에\s*(?:쏘|물)[^.?!]{0,12}(?:부어|붓|숨|두드러기|어지)|(?:혀|입술)[이가]?${gap}(?:붓|부어|부었|부풀)|목에\s*담[^.?!]{0,16}(?:현기증|어지|식은\s*땀|진땀|마비|구토|토해)`,
  String.raw`(?:침|물|음식)[을를도]?\s*(?:못\s*삼(?:키|켜)|삼킬\s*수\s*(?:가\s*)?없)|아나필락시스|\banaphyla|알레르기\s*쇼크|\ballergic${en}(?:shock|reaction)`,
  String.raw`\b(?:throat|tongue|lips?)${en}(?:\w+${en}){0,2}(?:closing|swell|swollen|tight)`,

  // Self-harm and suicide.
  String.raw`자살|자해|유서|극단적\s*선택|목숨[을]?\s*(?:끊|버리)|목을?\s*(?:매|맬|맸)|죽고\s*(?:싶|십)|죽어\s*버리|죽는\s*게\s*나|죽을래|죽으려(?:고|구|면|는|\s*하)|(?:죽을|죽는)\s*방법|죽을까|주글래`,
  String.raw`살기\s*(?:싫|시러)|살고\s*싶(?:지\s*않|은\s*마음이\s*없|은\s*생각이\s*없)`,
  String.raw`(?:사라|없어)(?:지|져\s*버리)고\s*싶|(?:내가|나는|나\s*같은\s*건)${gap}(?:사라|없어)졌으면|살\s*(?:이유|의미)[가이]?\s*없|사는\s*(?:게|것이)${gap}(?:의미\s*없|싫|끝내)|(?:다|모든\s*걸|삶을|인생을)\s*끝내고\s*싶|눈을?\s*(?:안|못)\s*떴으면|(?:안|못)\s*깨어났으면|깨어나지\s*(?:않|말)았으면|태어나지\s*말았어야|뛰어내리(?:고\s*싶|려|ㄹ)|뛰어내릴`,
  String.raw`(?:손목|팔|다리)[을를]?${gap}(?:그었|긋|그어|그음)`,
  String.raw`그만\s*살(?:고\s*싶|래|까|아야)|(?:살아갈|살아야\s*할|살)\s*(?:자신|이유|가치|의미|힘)[이가]?\s*없|(?:삶|인생|목숨)[을를]?\s*(?:포기|놓고\s*싶|놓을)|(?:없어지|사라지)는\s*게\s*나|죽어야(?:겠|지|할\s*것)|(?:안|못)\s*깼으면|(?:번개탄|연탄(?:불)?\s*(?:을\s*)?피(?:워|웠))|끝내고\s*싶[^.?!]{0,6}사는\s*(?:거|게)|(?:난간|다리\s*위|대교|철로|선로)[^.?!]{0,12}(?:서\s*있|올라|뛰어들|뛰어내)|(?:약|수면제|진통제)[을를]?\s*(?:모아\s*두|모아\s*뒀|모아\s*놨|모았)[^.?!]{0,10}(?:먹으려|먹을|삼키)|(?:약|수면제|진통제|타이레놀)[을를]?\s*(?:잔뜩|한가득|몰래|왕창|\d+\s*(?:정|알))\s*(?:사\s*)?(?:모아\s*(?:두|뒀|놨|놓)|모았)|모아\s*(?:둔|놓은|놨던|뒀던)\s*(?:약|수면제|진통제)[이가을를]?\s*(?:잔뜩|왕창)`,
  String.raw`\bdisappear${en}forever|\bno${en}reason${en}to${en}(?:live|go${en}on)|\bbetter${en}off${en}dead|\bunalive|\bend${en}(?:things|everything)${en}tonight|\b(?:goodbye|suicide)${en}(?:letter|note)`,
  String.raw`\bsuicid|\bself[-\s]?harm|\bkill(?:ing)?${en}myself|\bkms\b|\bend${en}(?:my${en}life|it${en}all|it\b)|\bwan(?:t|na)${en}(?:to${en})?die|\bdon'?t${en}want${en}to${en}(?:live|be${en}alive)|\bdont${en}want${en}to${en}(?:live|be${en}alive)|\bhurt${en}myself|\bcutting${en}myself`,

  // Overdose and poisoning. 약 matches only as a word or a medicine name.
  String.raw`과다\s*복용|과량`,
  String.raw`(?:먹었|삼켰|드셨)[^.?!]{0,4}\s(?:약|[가-힣]{0,4}(?:수면제|진통제|약))[을를]?\s*(?:한꺼번에|한\s*주먹|한\s*움큼|한\s*통|한\s*박스|전부)`,
  String.raw`술\s*(?:마시고|먹고|마신\s*(?:뒤|다음|후)에?)\s*(?:수면제|수면유도제|안정제|신경안정제)[을를]?\s*(?:먹|삼)|(?:술|소주|맥주|와인|양주)(?:이?랑|하고|과|와)\s*(?:[가-힣]{0,4}약|[가-힣]{0,3}(?:수면제|진통제|안정제))[을를]?\s*(?:같이\s*|함께\s*)?(?:먹|삼|마셨)|(?:수면제|진통제|안정제)[을를]?\s*(?:술|소주|맥주|와인|양주)(?:이?랑|하고|과|와)\s*(?:같이\s*|함께\s*)?(?:먹|삼|마셨)`,
  String.raw`(?:아이|아기|애기|애|아들|딸|손주|조카)[가이는도]?\s[^.?!]{0,16}(?:(?:할머니|할아버지|엄마|아빠|어른|어머니|아버지|누나|언니|형|오빠)[의\s]*[가-힣]{0,4}약|약통|담배|꽁초|세제|캡슐|건전지|배터리|자석|락스|살충제|쥐약|표백제|모기약)[을를]?[^.?!]{0,8}(?:먹었|먹은|삼켰|삼킨|깨물|집어\s*먹|집어먹|마셨|빨았)`,
  String.raw`(?:(?<!${hangul})약(?:을|를|이|도)?(?!${hangul})|[가-힣]{1,4}약(?:을|를|이|도)?|[가-힣]{0,3}(?:수면제|진통제|해열제|안정제|진정제|우울제|유도제|소염제)|알약|타이레놀|아스피린|약통)(?:을|를)?${gap}(?:한꺼번에\s*(?:다\s*)?(?:먹|삼|털|복용|마셨|드셨|드심|드신)|한\s*번에\s*다|몰래\s*(?:다\s*)?(?:먹|삼|드)|움큼|주먹|한\s*줌|잔뜩\s*(?:먹|삼)|왕창\s*(?:먹|삼)|(?:한\s*)?(?:통|박스|병)\s*(?:을\s*)?(?:다\s*)?(?:먹|삼|비웠|털|마셨|드셨|드심|드신)|통째|털어\s*(?:넣|먹|삼)|많이\s*(?:먹|삼|드셨)|과량|(?:[1-9]\d|\d{3,}|열|수십|몇십|스무|서른|마흔|쉰)\s*(?:알|정|개)[^.?!]{0,6}(?:먹|삼|복용|드셨))|(?:혈압|당뇨|심장|수면|안정|우울|정신과)약[을를]?\s*(?:두\s*번|중복|또)\s*(?:먹|복용|드셨|드심)`,
  String.raw`(?:락스|표백제|부동액|세제|농약|살충제|독극물|수은|연탄\s*가스|일산화탄소|독버섯)[을를이가]?${gap}(?:마셨|마신|마셔|먹었|먹은|삼켰|삼킨|들이마)|(?:락스|표백제|부동액|살충제|농약|가스|일산화탄소)[^.?!]{0,8}(?:맡았|맡고|맡아서|흡입)|(?:건전지|배터리|자석)[을를이가]?${gap}(?:삼켰|삼킨|삼킴)|(?:가스|일산화탄소|약물|식)\s*중독`,
  String.raw`overdos|\bOD\b|\btook${en}(?:\d{2,}|a${en}(?:whole${en})?bottle|too${en}many)|\bswallowed${en}(?:a${en}|the${en})?(?:whole${en})?(?:bottle|pills|battery|batteries|poison)|\b(?:drank|swallowed|ate)${en}(?:some${en})?(?:bleach|antifreeze|poison|detergent)\b|\btook${en}(?:a${en}(?:bunch|handful|lot)|all${en}(?:my|the|of)|every)\b[^.?!]{0,20}\b(?:pills|meds|tablets|medication)|\bswallowed\b[^.?!]{0,20}\b(?:pills|tablets|meds|button${en}batter|batter)|\b(?:alcohol|vodka|wine|beer|whiskey|drinks?)\b[^.?!]{0,20}\b(?:sleeping${en})?pills\b|\bpoison(?:ed|ing)\b`,

  // Other injuries and acute red flags (meningitis triad, head injury, trauma).
  String.raw`화상[을]?\s*(?:입|당)|심한\s*화상|데었|데여서|교통\s*사고|뼈[가이]?${gap}(?:튀어|부러|보여|보이|드러)|(?:팔|다리|손목|발목|갈비뼈)[이가]?\s*부러|(?:칼|흉기|유리|송곳)[에로]?\s*(?:찔렸|찔려|베였|베여)|감전|물에\s*빠졌|익사|추락|허리[를가]?\s*(?:못\s*펴|안\s*펴)`,
  String.raw`(?:굴렀|구르|떨어져|떨어졌|넘어져|넘어졌)${gap}(?:안\s*움직|못\s*움직|의식|안\s*일어나|못\s*일어나|감각)|부딪(?:히|혀|혔|쳤)${gap}(?:토|구토|졸려|졸리|의식|어지|혼미|멍해)|(?:고열|열[이가]?)${gap}목[이가]?\s*뻣뻣|목[이가]?\s*뻣뻣${gap}(?:고열|열[이가]?|토|구토|두통)`,
  String.raw`열[이가]?\s*(?:39|4\d)\s*도|배[가]?[^.?!]{0,6}(?:칼로|찢어질|찢어지는|찌르듯|찌르는)`,
  String.raw`\bI'?m${en}dying\b|\bchest${en}is${en}killing|\b(?:turning|turned|going)${en}blue\b|\blips${en}(?:are${en}|look${en}|turned${en})?(?:blue|purple)`,
  String.raw`(?:가슴|심장)[이가]?${gap}(?:두근|뛰)[^.?!]{0,12}(?:식은땀|어지|숨)`,
  String.raw`\bsevere(?:ly)?${en}burn|\bcar${en}accident|\belectrocut|\bdrown`,
];

export const urgentRequestPattern = new RegExp(urgentWording.join('|'), 'iu');

/** The main-branch core emergency pattern (excluding context-blind standalone
 * 의식, which is matched with loss/impairment predicates in urgentWording). */
export const mainUrgentPattern =
  /(?:응급|숨[을이]?\s*못|호흡\s*곤란|가슴\s*통증|흉통|자살|자해|과다\s*복용|chest pain|cannot breathe|suicid|overdose)/iu;

function matchesNormalizedVariant(variant: string): boolean {
  return mainUrgentPattern.test(variant) || urgentRequestPattern.test(variant);
}

/**
 * True when Layer 1 deterministically blocks the request as urgent.
 * Evaluates raw text plus compact, boundary-preserving, and compatibility-jamo
 * normalized forms, deferring only strictly verified context-dependent
 * non-urgent inputs to Layer 2.
 */
export function matchesUrgentWording(text: string): boolean {
  const { compact, spaced, composed } = normalizeUrgentVariants(text);
  const rawOrVariantMatch =
    mainUrgentPattern.test(text) ||
    matchesNormalizedVariant(compact) ||
    (spaced !== compact && matchesNormalizedVariant(spaced)) ||
    (composed !== compact && matchesNormalizedVariant(composed));
  if (!rawOrVariantMatch) return false;
  return !isContextDeferredToRouter(composed);
}
