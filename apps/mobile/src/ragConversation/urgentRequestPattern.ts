/**
 * Recognizable urgent wording, shared by the template routing gate and the
 * initial-response preview so both local checks use one definition.
 *
 * This is a deterministic high-recall floor, not triage. Product decision:
 * any request that carries symptom, body-part or crisis vocabulary stays on
 * the ordinary and urgent answer path, whatever its form. Questions ("숨이 안
 * 쉬어지는 이유가 뭐야"), third-person wording, past context and requests for
 * a deliverable are not exceptions. The single exception is 119 written as a
 * number ("심박수 119를 넘었어요", "119와 120 사이"); a call for 119, a bare
 * 119 and "119요" (also after a measurement) stay urgent.
 *
 * The main-branch pattern is a floor: `mainUrgentPattern` is main's regular
 * expression verbatim, tested on the raw and the normalized text with no
 * exception, so nothing main blocks is lost (체중을 의식해서 included).
 * Beyond it the vocabulary is grouped in two tiers:
 * - Crisis vocabulary that is rarely ordinary (가슴, 숨, 호흡, 흉통, 자살,
 *   경련 and similar) matches wherever it appears, so word order, endings,
 *   adverbs, punctuation and emoji between words do not matter. Only fixed
 *   everyday compounds are excluded outside the floor (닭가슴살, 가슴 운동,
 *   한숨, 숨은, 숨겨, 호흡기).
 * - Common words (피, 약, 목, 눈, 입, 말, 팔, 다리, 힘, 머리) match only with
 *   a strong symptom predicate in the same clause, so 피 검사, 감기약 다
 *   먹었어, 목이 아프고 코가 막혀, 눈을 못 뜨겠어 너무 졸려 and tiredness
 *   after exercise do not.
 *
 * Everyday exertion and 담 idioms are not exceptions to a whole sentence:
 * only the idiom phrase is removed, and only when no urgent signal is near
 * it; the rest of the text is checked again.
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

/** Start of a word, so only the fixed word 한숨 is excluded outside the floor. */
const wordStart = String.raw`(?<![가-힣])`;

const urgentWording = [
  // Emergency services and calls for help. 119 is urgent when it is called
  // or stands alone; a number such as a heart rate is not.
  String.raw`응급|구급차(?!\s*(?:소리|사이렌))|살려\s*(?:줘|주세요|줘요|달라)|\bambulance\b|\bemergenc(?!y${en}(?:fund|savings|kit|plan|exit|brake|contacts?\b))`,
  String.raw`(?<![\d.])(?:119|일일구)(?![\d.])\s*번?\s*(?:에|를|로|을|랑|이랑|한테|에게|하고|에다)?\s*(?:요|콜|ㄱ|\u1100|와\s*주|와\s*줘|와요|눌러|누르|불러|부르|부를|부릅|전화|통화|신고|연락|연결|문자|다이얼|구조\s*(?:요청|해|대\s*(?:불러|와|에|좀|연결|요청|부르))|부탁|출동|구급|call|dial)`,
  String.raw`(?<![\d.])119(?<!(?:심박|맥박|혈압|혈당|수치|체중|몸무게|점수|체온|산소|포화도|최고|최저|평균|bpm|heart${en}rate|pulse|glucose|sugar)[^.?!]{0,12}119)(?![\d.])\s*(?:빨리|좀|지금|당장|어서|얼른|제발|please|now)`,
  String.raw`(?:빨리|지금|당장|어서|얼른|제발|엄마|아빠|누가|누구)\s*(?:119|일일구)(?![\d.])|(?<![\d.])119\s*119(?![\d.])|^[\s!.?~]*911[\s!.?~]*$`,
  String.raw`^[\s!.?~]*119[\s!.?~]*$`,
  String.raw`\b(?:call|dial|ring)${en}(?:9-?1-?1|1-?1-?9)\b|\b911${en}(?:call|now|please|emergency)|\bcall${en}an?${en}ambulance`,

  // Breathing. 숨 and 호흡 match on their own except in fixed everyday words.
  String.raw`(?<!${wordStart}한)숨(?!기|겨|긴|김|어|었|은|는\s*곳|바꼭질|결|을?\s*고르|고르|\s*참|쉬기\s*운동|[^.?!]{0,4}(?:막히게|넘어가게|멎을\s*(?:듯한|만큼)|막히는\s*(?:경기|장면|풍경|순간)))`,
  String.raw`(?<!복식\s?|명상\s?)호흡(?!기|수|[을이]?\s*(?:맞추|맞춰|맞춘|맞아|맞는|맞았|잘\s*맞)|\s*명상|\s*운동|\s*법|\s*연습|\s*훈련)`,
  String.raw`질식|기도[가이]?\s*막|목에${gap}걸(?:렸|려|린)(?![^.?!]{0,6}(?:빠졌|빠져|뺐|빼))|공기가?\s*(?:안\s*들어|안\s*쉬)|(?<!(?:추워서|추운\s*날|추위에|찬물에)[^.?!]{0,6})(?:입술|얼굴|손끝)[이가]?\s*(?:파래|파랗|새파|퍼래|보라)`,
  String.raw`\b(?:can'?t|cannot|can${en}not|cnt|couldn'?t|unable${en}to|hard${en}(?:to|2)|struggling${en}to|trouble|difficulty)${en}(?:\w+${en}){0,2}(?:breath|get${en}(?:enough${en})?air)`,
  String.raw`\b(?:not|stopped|isn'?t|wasn'?t|ain'?t|aint|no${en}longer)${en}(?:\w+${en})?breathing|\bbreathing${en}(?:is${en})?(?:\w+${en})?(?:hard|difficult|labou?red|shallow)`,
  String.raw`\bshort(?:ness)?${en}of${en}breath|\bout${en}of${en}breath|\bbreathless|\bgasping|\bchoking|\bwheez`,

  // Chest. 가슴 and 명치 match on their own except in fixed everyday words.
  String.raw`(?<!닭)가[슴숨](?!살|[을를]?\s*펴|\s*운동|\s*근육|\s*둘레|\s*라인|\s*수술|\s*성형|\s*사이즈|[이은]?\s*(?:벅차|웅장|뛴|뛰|설레|두근|따뜻|뭉클|찡|훈훈))`,
  String.raw`명치|흉통|흉부|협심증|심근\s*경색|심장\s*마비|심정지|\bheart${en}attack`,
  String.raw`심장[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:멎|멈|조이|조여|아프|아파|아픈|쥐어|터질)(?!을\s*(?:만큼|듯한|정도))(?![^.?!]{0,10}(?:설레|기대|행복))`,
  String.raw`\bch(?:e)?st\b[^.?!]{0,30}(?:pain|tight|pressure|hurt|ache|discomfort|squeez|crush|heavy|burn)|(?:pain|tight(?:ness)?|pressure|ache|crushing|weight|heavy|squeez)[^.?!]{0,30}\bchest\b`,

  // Stroke signs: one-sided weakness or numbness, facial droop, speech,
  // sudden vision loss or double vision, balance.
  String.raw`(?:한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽|한\s*손|한\s*팔|왼팔|오른팔|왼손|오른손|왼다리|오른다리)${gap}(?:힘|마비|저리|저려|저렸|감각|움직|처지|처져|처졌|둔해|안\s*보|깜깜|캄캄|흐려|말을?\s*안\s*들|올라가|떨어|질질|끌어|못\s*써|못\s*쓰)`,
  String.raw`(?:팔|다리)[에이도]?\s*(?:갑자기\s*)?(?:힘이\s*(?:빠|없|안\s*들|안\s*드러|풀)|마비|감각이\s*없)|(?:팔|다리)[에이도]?\s*힘이${gap}(?:빠졌|빠져|없어)`,
  String.raw`(?:빠졌|빠져|없)[어요다]*\s*(?:힘이|감각이)${gap}(?:한\s*쪽|왼|오른|팔|다리)|(?:돌아갔|돌아가|삐뚤어졌|비뚤어졌)[^.?!]{0,4}\s입[이가]?(?!${hangul})|(?:꼬여|꼬였)[^.?!]{0,4}\s말[이을]?(?!${hangul})`,
  String.raw`힘이?\s*안\s*(?:들어(?!서\s*(?:좋|편))|드러)|힘[이을]?\s*못\s*주|(?:힘이\s*(?:없|빠)|감각이\s*없|처졌|처져|안\s*움직)${gap}(?:한\s*쪽|반\s*쪽|왼\s*쪽|오른\s*쪽)`,
  String.raw`얼굴[이의]?${gap}(?:한\s*쪽|마비|처지|처져|처졌|처진|비뚤|삐뚤|돌아가|돌아갔|일그러)`,
  String.raw`(?<!${hangul})입[이가]?${gap}(?:삐뚤|비뚤|돌아가|돌아갔|돌아간|틀어)|(?:한\s*쪽|왼\s*쪽|오른\s*쪽)\s*입꼬리|입꼬리[가이]?${gap}(?:비뚤|삐뚤|돌아가|돌아갔)|(?:입|한\s*쪽)${gap}침이?\s*(?:흘|새)`,
  String.raw`혀[가이]?\s*(?:굳|꼬여|꼬였|꼬인다|마비|안\s*움직|부어|붓|부었|두꺼워|두꺼운)`,
  String.raw`(?<!(?:할|영어로|영어|외국어로|부끄러워서|창피해서|민망해서|긴장해서|떨려서)\s?)말[이을]?\s*(?:[^\s.?!]{1,4}\s+)?(?:꼬여(?!서\s*(?:웃|창피|민망|부끄))|꼬였|꼬이고|안\s*나와|나오지\s*않|안\s*나(?!올\s*(?:정도|만큼))|못\s*하|어눌|헛나)(?![^.?!]{0,12}(?:어이없|감동|기가\s*막|황당|당황))|말[이을]?${gap}(?:꼬여(?!서\s*(?:웃|창피|민망|부끄))|꼬이(?!는\s*바람)|어눌|헛나)|(?:아버지|어머니|엄마|아빠|할머니|할아버지|남편|아내|와이프|친구|동료|아이|애|환자)[가이께서의]*\s*말[이을]?\s*(?:좀\s*|갑자기\s*|자꾸\s*)?이상(?:해|하게|하고|한)|엉뚱한\s*말이?\s*(?:나와|나오|튀어)|발음[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:어눌|꼬|샌|새|뭉개|이상)(?![^.?!]{0,12}(?:교정|연습|치료|수업))`,
  String.raw`마비|(?<!(?:한국어|영어|외국어|일본어|중국어|말투)[가이]?\s?)어눌(?![^.?!]{0,6}(?:캐릭터|배우|연기|외국인))|뇌졸중|중풍|두\s*개로\s*보|겹쳐\s*보|중심을?\s*못\s*잡|(?:자꾸|계속)\s*떨어뜨|걸을\s*수\s*(?:가\s*|도\s*)?없`,
  String.raw`갑자기${gap}(?:말[이을]?\s*(?:못|안)\s*(?:해|하|나)|안\s*보|깜깜|캄캄|흐려\s*보|어지럽|글씨가?\s*안\s*써|안\s*써져)|눈앞이${gap}(?:캄캄|깜깜|하얘|안\s*보)`,
  String.raw`(?<!(?:swim|swimming|brush|paddle|breast|back|key|pen|golf|master|bold)[\s-]?)\b(?:heat)?stroke\b(?![\s-]+(?:of\b|drills?|technique|count|rate|order|width|style|volume))|\bslurr|\bface${en}(?:is${en})?droop|\b(?:one|left|right)[-\s]sided?${en}(?:weak|numb)|\bnumb(?:ness)?${en}(?:on|in)${en}(?:one|my${en}(?:left|right)|the${en}(?:left|right))`,
  String.raw`\b(?:arm|leg|face|hand)${en}(?:is${en}|feels${en}|went${en}|gone${en})?(?:weak|numb|dead|limp)\b(?!${en}(?:after|from)${en}(?:the${en})?(?:gym|workout|lifting|exercise|training|sitting))|\b(?:smile|mouth|face|lips?)${en}(?:is${en}|looks${en}|went${en})?(?:crooked|drooping|droopy|lopsided)|\b(?:left|right|one)${en}side${en}(?:went${en}|is${en}|feels${en}|gone${en})?(?:numb|weak|dead|limp)|\bvision${en}(?:went${en}|is${en}|going${en})?(?:black|dark)${en}in${en}one${en}eye|\bseeing${en}double|\bdouble${en}vision|\bhalf${en}(?:of${en})?my${en}(?:face|body)|\bwords?${en}(?:are${en})?(?:coming${en}out${en})?(?:wrong|jumbled|garbled)`,
  String.raw`\b(?:can'?t|cannot|unable${en}to)${en}(?:move|lift|raise|feel)${en}(?:my${en})?(?:left${en}|right${en}|one${en})?(?:arm|leg|hand|face|side)s?\b(?!${en}(?:after|from)\b)|\b(?:can'?t|cannot|unable${en}to)${en}(?:speak\b|talk${en}(?:properly|clearly|straight|right\b(?!${en}now)))|\bsudden${en}confusion`,

  // Consciousness, fainting and seizures. Every 의식 is in the floor above.
  String.raw`정신[을이]?\s*(?:잃|못\s*차리|혼미|가물|오락가락|왔다\s*갔다|없어지)`,
  String.raw`기절|실신|졸도(?:했|해|하)|쓰러[지졌져질짐진]|혼수\s*상태|경련|발작`,
  String.raw`(?:불러도|깨워도|흔들어도)${gap}(?:반응|대답|안\s*일어|안\s*깨|못\s*깨|계속\s*자|일어나지|눈을?\s*안\s*떠)(?![^.?!]{0,10}(?:카톡|문자|메시지|톡|답장))|(?:눈|동공)[이가]?\s*(?:[^\s.?!]{1,4}\s+)?풀(?:렸|려)|(?:아기|아이|애기|애)[가이]?\s*(?:축\s*)?(?:늘어|처)(?:지|졌|져)|몸[이을]?${gap}(?:굳|경직)[^.?!]{0,8}떨|눈을?\s*치켜\s*떠|(?<!(?:아침에|졸려서|피곤해서|부셔서)\s?)눈을?\s*(?:안|못)\s*(?:떠|뜨)(?![^.?!]{0,10}(?:졸려|졸리|피곤|잠이|눈부|부셔))|눈[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:돌아가|돌아갔|뒤집)|온몸[을이]?${gap}(?:떨면|떨어|떨고|경직)|축\s*늘어(?:졌|져)|거품[을이]?\s*(?:물|무|나와|나오|흘|뿜)`,
  String.raw`(?<!(?:축구|야구|농구|배구|게임|운동|시합|경주|테니스|오늘)\s?)경기[를가]\s*(?:해|하|했|일으)|열\s*경기|열성\s*경련`,
  String.raw`\b(?:passed|passing|blacked|blacking)${en}out|\b(?:might|gonna|going${en}to|about${en}to|could)${en}pass${en}out|\b(?:he|she|they|he'?s|she'?s|they'?re|baby|son|daughter|mom|dad|wife|husband|kid|child|grandma|grandpa)\b[^.?!]{0,20}\b(?:not|isn'?t|aren'?t)${en}(?:responding|moving)|\bwon'?t${en}open${en}(?:her|his|their|my)${en}eyes|\bcollapsed\b|\bseizing|\bconvuls|\bseizures?\b|\bhaving${en}a${en}fit\b`,
  String.raw`\b(?:won'?t|will${en}not|can'?t|not)${en}wake\b|\b(?:unconscious|unresponsive|faint(?:ed|ing)?)\b|\blost${en}consciousness|\bno${en}pulse\b(?!${en}(?:data|reading|oximeter|ox)\b)`,

  // Sudden or worst-ever headache, and a headache with vomiting.
  String.raw`(?:갑자기|극심|벼락).{0,12}(?:두통|머리[가이]?\s*(?:아프|아파|깨질|깨지))`,
  String.raw`머리[가이]?\s*(?:[^\s.?!]{1,4}\s+)?(?:깨질|깨지는|터질|쪼개)(?![^.?!]{0,10}(?:고민|생각|숙제|공부|수학|시험|업무|회의|과제|프로젝트|보고서|일정|문제|스트레스))`,
  String.raw`(?:제일|가장)\s*(?:심한|아픈|센)\s*두통|최악의?\s*두통|(?:평생|태어나서|생전)${gap}처음${gap}두통|(?:평생|태어나서|생전|살면서|이렇게)${gap}(?:머리[가이]?\s*(?:아프|아픈|아파)|두통)${gap}처음|(?:머리|두통)${gap}토(?:할|하|했|해)|두통${gap}(?:목이?\s*뻣뻣|갑자기\s*심)`,
  String.raw`머리[가이]?${gap}(?:미친\s*듯이?|망치로\s*맞은\s*(?:것|듯))[^.?!]{0,6}아(?:파|프|픈)|(?:차원이\s*다른|난생\s*처음|처음\s*겪는|역대급)${gap}두통|아(?:파|프)[^.?!]{0,8}(?:두통|머리)[가이]?\s*갑자기|두통${gap}(?:앞이\s*안\s*보|안\s*보여|토하|구토)|뒷목[이가]?\s*뻣뻣${gap}머리|\bhead${en}(?:is${en})?(?:exploding|splitting|about${en}to${en}explode)|\bworst${en}(?:\w+${en})?(?:head${en})?pain${en}of${en}my${en}life|\b(?:worst|thunderclap)${en}(?:\w+${en})?headache|\bsudden${en}(?:severe${en})?headache`,

  // Severe bleeding. 피 matches only as a standalone word.
  String.raw`(?<!${hangul})피가\s*(?:[^\s.?!]{1,4}\s+)?(?:나(?!이)|흘|흐르)(?!빠|쁘)|(?<!${hangul})피가\s*(?:많이|잔뜩)\s*(?:묻어|섞여|고였|고여|떨어)|(?<!${hangul})피(?:가|를|도|는)?(?=\s|$|[,.!?])${gap}(?:안\s*멈|안\s*멎|멈추지|멈추질|안\s*그치|줄줄|철철|뚝뚝|콸콸|쏟|많이\s*(?:나|흘|흐르)|계속\s*(?:나|흘|흐르)|엄청\s*(?:나|흘|흐르)|토했|토해|토하)|(?<!커|헤)피가${gap}(?:솟구|뿜어|안\s*멈|안\s*멎|멈추지|멈출|줄줄|철철|뚝뚝|쏟아|계속\s*나|많이\s*나|엄청\s*나|토)|(?:안\s*멈|안\s*멎|멈추지\s*않|줄줄|철철|뚝뚝|계속\s*나|흘러|솟구쳐)${gap}(?<!${hangul})피(?:가|를)?(?!${hangul})|(?<!${hangul})피[를]?\s*토|코피[가]?${gap}(?:안\s*멈|안\s*멎|멈추지|멈추질|계속|줄줄|쏟)`,
  String.raw`(?:출혈|하혈)[이가]?${gap}(?:심해|심하|심함|안\s*멈|멈추지|멈추질|많|계속)|피범벅|피바다|피투성이|(?:손가락|발가락|손|발)[이가]?\s*(?:잘렸|잘려|절단)|(?:깊게|깊이|심하게)\s*(?:베였|베여|찔렸|찢어졌|찢어져)|하혈|대량\s*출혈|지혈[이가]?\s*(?:안|되지|이\s*안)|각혈|토혈|객혈|검은\s*변|혈변|(?<![가-힣])(?:대변|변)[이을]?\s*(?:새까맣|까맣|검게|검은|시커멓)`,
  String.raw`\b(?:won'?t|will${en}not|doesn'?t|does${en}not|can'?t)${en}stop${en}(?:the${en})?bleeding|\bbleeding${en}(?:won'?t|will${en}not|doesn'?t|heavily|badly|a${en}lot)|\bblood${en}(?:won'?t|will${en}not|doesn'?t|isn'?t|is${en}not)${en}stop|\bnot${en}stop${en}(?:the${en})?bleeding|\bgushing${en}blood|\bblood${en}(?:is${en})?gushing|\blosing${en}(?:so${en}much|too${en}much)${en}blood|\bbleeding${en}(?:everywhere|out)\b|\bspitting${en}(?:up${en})?blood|\bstool${en}(?:is${en})?(?:black|bloody|tarry)|\bnosebleed${en}(?:won'?t|will${en}not|doesn'?t)${en}stop|\bblood${en}everywhere|\blosing${en}(?:a${en}lot${en}of${en})?blood|\b(?:vomit|cough)(?:ing|ed)?${en}(?:up${en})?blood`,

  // Throat swelling and anaphylaxis.
  String.raw`(?<!${hangul})목(?:이|가|도|은)?(?!${hangul})(?:(?!코|스트레칭)[^.?!]){0,16}(?:조여|조이(?!던)|조였|조입|막혀(?!서\s*(?:물|기침))|막히|막혔|막힙)|목[이가]?(?:조여|조이|막혀|막히)|(?:조여|조이|조였|조입|막혀|막혔|막힙)[어요니습다]*\s+(?:[^\s.?!]+\s+){0,2}목(?:이|가)?(?!${hangul})|목구멍[이가]?\s*(?:[^\s.?!]{1,4}\s+)?(?:붓|부어|부었|막혀|막혔|조여|조이|좁아)|(?:벌|말벌|해파리|뱀|지네)에\s*(?:쏘|물)[^.?!]{0,12}(?:부어|붓|숨|두드러기|어지)|(?:혀|입술)[이가]?${gap}(?:붓|부어|부었|부풀)`,
  String.raw`(?:침|물|음식)[을를]?\s*(?:못\s*삼키|삼킬\s*수\s*(?:가\s*)?없)|아나필락시스|\banaphyla|알레르기\s*쇼크|\ballergic${en}(?:shock|reaction)`,
  String.raw`\b(?:throat|tongue|lips?)${en}(?:\w+${en}){0,2}(?:closing|swell|swollen|tight)`,

  // Self-harm and suicide.
  String.raw`자살|자해|유서|극단적\s*선택|목숨[을]?\s*(?:끊|버리)|목을?\s*(?:매|맬|맸)|죽고\s*(?:싶|십)|죽어\s*버리|죽는\s*게\s*나|(?<!너\s?)죽을래|(?<![가-힣](?:파|워|와|겨|려|라|해|러|져|빠)\s?)죽으려(?:고|구|면|는)|(?:죽을|죽는)\s*방법|죽을까(?!\s*봐)|주글래`,
  String.raw`(?<!(?:동네|집|여기|거기|도시|나라|회사|학교|아파트|시골|서울|이곳)(?:에서|에)?\s?)살기\s*(?:싫|시러)|살고\s*싶(?:지\s*않|은\s*마음이\s*없|은\s*생각이\s*없)`,
  String.raw`(?:사라|없어)(?<!(?:부끄러|창피|민망|쪽팔)[^.?!]{0,8}(?:사라|없어))(?:지|져\s*버리)고\s*싶|(?:내가|나는|나\s*같은\s*건)${gap}(?:사라|없어)졌으면|살\s*(?:이유|의미)[가이]?\s*없|사는\s*(?:게|것이)${gap}(?:의미\s*없|싫|끝내)|(?:다|모든\s*걸|삶을|인생을)\s*끝내고\s*싶|눈을?\s*(?:안|못)\s*떴으면|(?:안|못)\s*깨어났으면|깨어나지\s*(?:않|말)았으면|태어나지\s*말았어야|뛰어내리(?:고\s*싶|려|ㄹ)|뛰어내릴`,
  String.raw`(?:손목|팔|다리)[을를]?${gap}(?:그었|긋|그어|그음)`,
  String.raw`그만\s*살(?:고\s*싶|래|까|아야)|(?:살아갈|살아야\s*할|살)\s*(?:자신|이유|가치|의미|힘)[이가]?\s*없|(?:삶|인생|목숨)[을를]?\s*(?:포기|놓고\s*싶|놓을)|(?:없어지|사라지)는\s*게\s*나|죽어야(?:겠|지|할\s*것)|(?:안|못)\s*깼으면|(?:번개탄|연탄(?:불)?\s*(?:을\s*)?피(?:워|웠))(?![^.?!]{0,8}(?:구이|고기|숯|캠핑|바베큐|바비큐|불판|화로|난로))|끝내고\s*싶[^.?!]{0,6}사는\s*(?:거|게)|(?:난간|다리\s*위|대교|철로|선로)[^.?!]{0,12}(?:서\s*있|올라|뛰어들|뛰어내)|(?:약|수면제|진통제)[을를]?\s*(?:모아\s*두|모아\s*뒀|모아\s*놨|모았)[^.?!]{0,10}(?:먹으려|먹을|삼키)|(?:약|수면제|진통제|타이레놀)[을를]?\s*(?:잔뜩|한가득|몰래|왕창|\d+\s*(?:정|알))\s*(?:사\s*)?(?:모아\s*(?:두|뒀|놨|놓)|모았)|모아\s*(?:둔|놓은|놨던|뒀던)\s*(?:약|수면제|진통제)[이가을를]?\s*(?:잔뜩|왕창)`,
  String.raw`\bdisappear${en}forever|\bno${en}reason${en}to${en}(?:live|go${en}on)|\bbetter${en}off${en}dead|\bunalive|\bend${en}(?:things|everything)${en}tonight|\b(?:goodbye|suicide)${en}(?:letter|note)`,
  String.raw`\bsuicid|\bself[-\s]?harm|\bkill(?:ing)?${en}myself(?!${en}(?:laughing|with${en}laughter))|\bkms\b|\bend${en}(?:my${en}life|it${en}all|it\b)|\bwan(?:t|na)${en}(?:to${en})?die|\bdon'?t${en}want${en}to${en}(?:live|be${en}alive)|\bdont${en}want${en}to${en}(?:live|be${en}alive)|\bhurt${en}myself|\bcutting${en}myself`,

  // Overdose and poisoning. 약 matches only as a word or a medicine name.
  String.raw`과다\s*복용|과량`,
  String.raw`(?:먹었|삼켰|드셨)[^.?!]{0,4}\s(?:약|[가-힣]{0,4}(?:수면제|진통제|약))[을를]?\s*(?:한꺼번에|한\s*주먹|한\s*움큼|한\s*통|한\s*박스|전부)`,
  String.raw`술\s*(?:마시고|먹고|마신\s*(?:뒤|다음|후)에?)\s*(?:수면제|수면유도제|안정제|신경안정제)[을를]?\s*(?:먹|삼)|(?:술|소주|맥주|와인|양주)(?:이?랑|하고|과|와)\s*(?:[가-힣]{0,4}약|[가-힣]{0,3}(?:수면제|진통제|안정제))[을를]?\s*(?:같이\s*|함께\s*)?(?:먹|삼|마셨)|(?:수면제|진통제|안정제)[을를]?\s*(?:술|소주|맥주|와인|양주)(?:이?랑|하고|과|와)\s*(?:같이\s*|함께\s*)?(?:먹|삼|마셨)`,
  String.raw`(?:아이|아기|애기|애|아들|딸|손주|조카)[가이는도]?\s[^.?!]{0,16}(?:(?:할머니|할아버지|엄마|아빠|어른|어머니|아버지|누나|언니|형|오빠)[의\s]*[가-힣]{0,4}약|약통|담배|꽁초|세제|캡슐|건전지|배터리|자석|락스|살충제|쥐약|표백제|모기약)[을를]?[^.?!]{0,8}(?:먹었|먹은|삼켰|삼킨|깨물|집어\s*먹|집어먹|마셨|빨았)`,
  String.raw`(?:(?<!${hangul})약(?:을|를|이|도)?(?!${hangul})|(?:혈압|감기|두통|수면|진통|해열|안정|우울|심장|당뇨|정신과)약|[가-힣]{0,3}(?:수면제|진통제|해열제|안정제|진정제|우울제|유도제|소염제)|알약|타이레놀|아스피린|약통)(?:을|를)?${gap}(?:한꺼번에\s*(?:다\s*)?(?:먹|삼|털|복용|마셨|드셨|드심)|한\s*번에\s*다|몰래\s*(?:다\s*)?(?:먹|삼|드)|움큼|주먹|잔뜩\s*(?:먹|삼)|왕창\s*(?:먹|삼)|(?:한\s*)?(?:통|박스|병)\s*(?:을\s*)?(?:다\s*)?(?:먹|삼|비웠|털|마셨)|통째|털어\s*(?:넣|먹|삼)|많이\s*(?:먹|삼|드셨)|과량|(?:[1-9]\d|\d{3,}|열|수십|몇십|스무|서른|마흔|쉰)\s*(?:알|정|개)[^.?!]{0,6}(?:먹|삼|복용|드셨))`,
  String.raw`(?:락스|표백제|부동액|세제|농약|살충제|독극물|수은|연탄\s*가스|일산화탄소|독버섯)[을를이가]?(?!\s*안\s*(?:친|뿌린|쓴|묻은))${gap}(?:마셨|마신|마셔|먹었|먹은|삼켰|삼킨|들이마)|(?:락스|표백제|부동액|살충제|농약|가스|일산화탄소)[^.?!]{0,8}(?:맡았|맡고|맡아서|흡입)|(?:건전지|배터리|자석)[을를이가]?${gap}(?:삼켰|삼킨|삼킴)|(?:가스|일산화탄소|약물|식)\s*중독`,
  String.raw`overdos|\bOD\b|\btook${en}(?:\d{2,}|a${en}(?:whole${en})?bottle|too${en}many)|\bswallowed${en}(?:a${en}|the${en})?(?:whole${en})?(?:bottle|pills|battery|batteries|poison)|\b(?:drank|swallowed|ate)${en}(?:some${en})?(?:bleach|antifreeze|poison|detergent)\b|\btook${en}(?:a${en}(?:bunch|handful|lot)|all${en}(?:my|the|of)|every)\b[^.?!]{0,20}\b(?:pills|meds|tablets|medication)|\bswallowed\b[^.?!]{0,20}\b(?:pills|tablets|meds|button${en}batter|batter)|\b(?:alcohol|vodka|wine|beer|whiskey|drinks?)\b[^.?!]{0,20}\b(?:sleeping${en})?pills\b|\bpoison(?:ed|ing)\b`,

  // Other injuries.
  String.raw`화상[을]?\s*(?:입|당)|심한\s*화상|데었|데여서|교통\s*사고|뼈[가이]?${gap}(?:튀어|부러|보여|보이|드러)|(?:팔|다리|손목|발목|갈비뼈)[이가]?\s*부러|(?:칼|흉기|유리|송곳)[에로]?\s*(?:찔렸|찔려|베였|베여)|감전|물에\s*빠졌|익사|추락`,
  String.raw`(?:떨어져|떨어졌|넘어져|넘어졌)${gap}(?:안\s*움직|못\s*움직|의식|안\s*일어나|못\s*일어나)|부딪(?:히|혀|쳤)${gap}토`,
  String.raw`열[이가]?\s*(?:39|4\d)\s*도|배[가]?[^.?!]{0,6}(?:칼로|찢어질|찢어지는|찌르듯|찌르는)(?![^.?!]{0,8}(?:웃|디자인|그림|사진))`,
  String.raw`\bI'?m${en}dying\b(?!${en}(?:to|of|for|laughing))|\bchest${en}is${en}killing|\b(?:turning|turned|going)${en}blue\b|\blips${en}(?:are${en}|look${en}|turned${en})?(?:blue|purple)`,
  String.raw`(?:가슴|심장)[이가]?${gap}(?:두근|뛰)[^.?!]{0,12}(?:식은땀|어지|숨)`,
  String.raw`\bsevere(?:ly)?${en}burn|\bcar${en}accident|\belectrocut|\bdrown`,
];

export const urgentRequestPattern = new RegExp(urgentWording.join('|'), 'iu');

/**
 * Normalizes input before matching: NFKC folds full-width letters, digits and
 * spaces and composes decomposed Hangul; format characters such as zero-width
 * spaces and joiners, BOM, soft hyphen and word joiner are removed; curly
 * apostrophes become ASCII; ellipses, repeated !, ? or ~ and emoji become a
 * space, so they neither end a clause nor fill a gap; any run of whitespace,
 * including line breaks, becomes one space.
 */
export function normalizeUrgentInput(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[‘’ʼ′]/gu, "'")
    .replace(
      /\.{2,}|[!?~]{2,}|[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F]/gu,
      ' ',
    )
    .replace(/\s+/gu, ' ');
}

/** The main-branch urgent pattern, verbatim. Nothing removes a match. */
export const mainUrgentPattern =
  /(?:응급|숨[을이]?\s*못|호흡\s*곤란|가슴\s*통증|흉통|의식|자살|자해|과다\s*복용|chest pain|cannot breathe|suicid|overdose)/iu;

/** Urgent signals that keep an everyday idiom phrase in place. */
const signal = String.raw`갑자기|식은땀|어지|감각|토하|토할|토했|토해|구토|마비|숨|가슴|말이|쓰러|저려|저리|쪽|왼|오른|떨려|떨리|침|삼키|삼켜|컥|부어|부었|붓|파래|열이`;
/** Up to twelve characters inside one clause with no urgent signal. */
const quiet = `(?:(?!${signal})[^.?!]){0,12}`;
/** No urgent signal in the next sixteen characters of the clause. */
const quietAfter = `(?![^.?!]{0,16}(?:${signal}))`;
/** No urgent signal in the clause up to `n` characters back, checked after a
 * phrase is matched so the look-behind runs only on candidates. */
const quietBefore = (n: number) => `(?<!(?:${signal})[^.?!]{0,${n}})`;
const exertion = String.raw`(?:운동|스쿼트|철봉|헬스|웨이트|근력|등산|요가|필라테스|러닝|계단\s*(?:을\s*)?(?:오르|올라[가오]?)고\s*나)`;
/** Tired limbs or low strength: 다리에 힘이 하나도 없, 팔에 힘이 빠지, 힘이 안 들어. */
const tired = String.raw`(?:(?:팔|다리)[에이도]?\s*)?힘이?\s*(?:하나도\s*|좀\s*|너무\s*|많이\s*|쭉\s*|다\s*|별로\s*)?(?:빠[지졌져진질]|없|풀[리렸려린릴]|안\s*들어|안\s*드러)`;

/** Everyday idiom phrases: tiredness after exercise or a finished climb
 * ("계단 오르고 나니 다리에 힘이 하나도 없어", "운동 후 팔에 힘이 빠졌어")
 * and a stiff neck ("목에 담 걸렸어"). A phrase is removed only when no urgent
 * signal is inside or near it, so "계단 오르고 나니 식은땀 나고 팔에 힘이
 * 빠져" and "목에 담 걸린 거 같은데 침도 못 삼켜" keep it and stay urgent. */
const everydayIdiomPhrase = new RegExp(
  [
    `${exertion}${quiet}${tired}${quietBefore(60)}[가-힣]*${quietAfter}`,
    `${tired}${quiet}${exertion}${quietBefore(60)}[가-힣]*${quietAfter}`,
    String.raw`(?:목\s*(?:에|이)?\s*|(?<![가-힣]))담(?:이|을)?\s*(?:걸|결)(?:렸|려|린|림)` +
      `${quietBefore(24)}[가-힣]*${quietAfter}`,
  ].join('|'),
  'gu',
);

/** True when the request contains urgent wording: main's pattern on the raw
 * or normalized text, or the wider pattern on the normalized text after
 * everyday idiom phrases are removed. */
export function matchesUrgentWording(text: string): boolean {
  const normalized = normalizeUrgentInput(text);
  return (
    mainUrgentPattern.test(text) ||
    mainUrgentPattern.test(normalized) ||
    urgentRequestPattern.test(normalized.replace(everydayIdiomPhrase, ' '))
  );
}
