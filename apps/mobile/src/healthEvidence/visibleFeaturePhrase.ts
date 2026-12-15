/**
 * A photo observation is kept only when it reads as a Korean noun phrase about
 * what a person can see: where it is, its colour, shape, size or count, and a
 * visible mark such as a spot, a mark or a swelling.
 *
 * Each word is parsed as optional prefixes, one or more content pieces and
 * optional endings, and every piece comes from a closed set grouped by role.
 * Endings cover particles, the plural and common adnominal forms, so ordinary
 * inflections such as "반점들", "손등에도" or "팔에 보이는" are read without
 * listing every inflected word. Any word that does not parse, such as a
 * condition name nobody listed, a confirmation like "확정" or a cause link
 * like "~로 생긴", makes
 * the whole phrase unreadable: an unknown word is rejected because it is not
 * a visible feature, not because it is known to be a diagnosis.
 */
const words = (text: string) => text.split(' ');

/** Side, degree or direction that prefixes a body part or a colour. */
const prefix = words('왼 오른 양 연 진 옅 짙 검 겉 속');

/** Where it is on the body. */
const location = words(
  '손 손등 손바닥 손가락 손톱 손목 손마디 마디 발 발등 발바닥 발가락 발톱 발목 ' +
    '발뒤꿈치 팔 팔꿈치 팔뚝 팔목 다리 무릎 종아리 정강이 허벅지 얼굴 이마 볼 뺨 코 ' +
    '콧등 턱 입 입가 입술 혀 잇몸 치아 목 어깨 가슴 배 등 허리 엉덩이 눈 눈가 ' +
    '눈꺼풀 눈썹 눈동자 흰자 귀 귓불 머리 두피 머리카락 피부 몸 옆구리 겨드랑이 관절',
);

/** Native colour words with their noun and adnominal forms. A Sino-Korean
 * colour is listed only with its 색 ending: a bare root such as 백 or 흑
 * could otherwise join a mark into a condition name (백 + 선). */
const colour = words(
  '붉은 빨간 빨강 불그스름한 푸른 파란 파랑 푸르스름한 노란 노랑 누런 노르스름한 ' +
    '흰 하얀 하양 검은 까만 검정 거무스름한 보라 보랏 분홍 초록 주황 자주 연두 ' +
    '적색 청색 황색 흑색 백색 녹색 홍색 자색 갈색 회색 살색 적갈색 황갈색 흑갈색 ' +
    '청록 하늘 살구 남색 붉어진 빨개진 연한 진한 옅은 짙은 색 빛 색깔 빛깔',
);

/** Visible marks and surface qualities. */
const mark = words(
  '자국 반점 점 얼룩 무늬 부위 부분 상처 딱지 물집 흉터 각질 갈라짐 부기 붓기 ' +
    '멍 긁힘 주름 털 혹 돌기 변색 윤기 건조함 표면 가장자리 경계 선 줄 띠 덩어리 ' +
    '알갱이 비늘 껍질 벗겨짐 모습 테두리',
);

/** Shape and size, including size by comparison with a common object. */
const form = words(
  '원 타원 사각 삼각 반원 형 모양 크기 둥근 동그란 네모난 세모난 길쭉한 납작한 ' +
    '뾰족한 불규칙한 작은 큰 넓은 좁은 긴 짧은 얇은 두꺼운 뚜렷한 흐린 희미한 ' +
    '촉촉한 거친 매끈한 건조한 둥그런 둥그스름한 동글동글한 고리 반지 별 동전 ' +
    '쌀알 콩알 좁쌀 팥알 정도 만한 만큼 남짓',
);

/** The -고 connective of the colour and form adjectives, which joins two
 * descriptions of the same mark as in "붉고 둥근 반점". Only these listed
 * adjectives connect; a verb or a claim never takes this form here. */
const connective = words(
  '붉고 희고 하얗고 검고 까맣고 노랗고 파랗고 푸르고 둥글고 동그랗고 작고 크고 ' +
    '넓고 좁고 길고 짧고 얇고 두껍고 거칠고 뚜렷하고 희미하고 볼록하고 납작하고 길쭉하고',
);

/** How it lies or appears, as an adnominal or adverb, never a finished verb. */
const appearance = words(
  '보이는 있는 없는 생긴 난 나 나타난 퍼진 번진 모인 흩어진 솟은 볼록한 오목한 ' +
    '부은 부어오른 갈라진 벗겨진 긁힌 패인 튀어나온 올라온 들어간 덮인 맺힌 ' +
    '번들거리는 걸친 이어진 뻗은 움푹 약간 살짝 다소 조금 꽤 넓게 작게 크게 길게 ' +
    '둥글게 붉게 희미하게',
);

/** Count and placement. Korean counting words only; digits are refused
 * elsewhere. 열 (ten) is left out because it would also read 발 + 열 (fever). */
const placement = words(
  '한 두 세 네 다섯 여섯 일곱 여덟 아홉 서너 너덧 몇 여러 개 군데 곳 쪽 한쪽 양쪽 ' +
    '왼쪽 오른쪽 위쪽 아래쪽 가운데 주변 안쪽 바깥쪽 근처 일부 전체 위 아래 밑 옆 ' +
    '사이 끝 전반',
);

/** Word endings: plural, particles and joiners. The means or cause particle
 * 로/으로 is deliberately absent: "각질로 생긴 흰 반점" or "긁힘으로 생긴
 * 자국" names a cause the photo cannot show. Other cause links (때문에,
 * 의한, 인한, 인해, 탓) and cause nouns (햇빛, 알레르기, 벌레) are not in any
 * piece set, so a phrase that uses them never parses. */
const ending = words(
  '들 씩 의 에 에서 에도 에는 도 과 와 및 이 가 을 를 만 까지 처럼 쯤 은 는 또는 ' +
    '이나 나 랑',
);

/** Joiners written as their own word between two observations, as in
 * "손등 및 팔의 작은 점". A comma is already a word boundary. */
const joiner = new Set(words('및 또는 그리고 혹은 과 와'));

const visible = new Set([...colour, ...mark, ...form, ...connective]);
const prefixes = new Set(prefix);
const contents = new Set([
  ...location,
  ...colour,
  ...mark,
  ...form,
  ...connective,
  ...appearance,
  ...placement,
]);
const endings = new Set(ending);
const longest = Math.max(
  ...[...prefixes, ...contents, ...endings].map(piece => piece.length),
);

/** Parse one word as prefix* content+ ending*. `seen` reports each content
 * piece so the phrase can require a colour, mark or form. */
function parseWord(word: string, seen: (piece: string) => void): boolean {
  // state 0: prefixes allowed; 1: after a content piece; 2: endings only.
  const reach: Set<number>[] = Array.from(
    { length: word.length + 1 },
    () => new Set<number>(),
  );
  const pieces: string[][] = Array.from({ length: word.length + 1 }, () => []);
  reach[0]!.add(0);
  for (let start = 0; start < word.length; start += 1)
    for (const state of reach[start]!)
      for (
        let size = 1;
        size <= longest && start + size <= word.length;
        size++
      ) {
        const piece = word.slice(start, start + size);
        const end = start + size;
        if (state === 0 && prefixes.has(piece)) reach[end]!.add(0);
        if (state < 2 && contents.has(piece)) {
          reach[end]!.add(1);
          pieces[end]!.push(...pieces[start]!, piece);
        }
        if (state >= 1 && endings.has(piece)) {
          reach[end]!.add(2);
          pieces[end]!.push(...pieces[start]!);
        }
      }
  const done = reach[word.length]!;
  if (!done.has(1) && !done.has(2)) return false;
  pieces[word.length]!.forEach(seen);
  return true;
}

/** Whole-phrase judgement: every word parses, and at least one content piece
 * names a colour, a visible mark or a form, not only a place on the body. */
export function isVisibleFeaturePhrase(value: string) {
  const parts = value
    .trim()
    .split(/[\s,.()]+/u)
    .filter(Boolean);
  let named = false;
  const note = (piece: string) => {
    if (visible.has(piece)) named = true;
  };
  // A joiner word needs an observation on both sides of it.
  const joined = (word: string, index: number) =>
    joiner.has(word) &&
    index > 0 &&
    index < parts.length - 1 &&
    !joiner.has(parts[index - 1]!) &&
    !joiner.has(parts[index + 1]!);
  return (
    parts.length > 0 &&
    parts.length <= 12 &&
    parts.every(
      (word, index) => joined(word, index) || parseWord(word, note),
    ) &&
    named
  );
}
