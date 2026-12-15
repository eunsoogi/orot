/**
 * A photo observation is kept only when every word is built from a closed
 * vocabulary of what a person can see: a body location, a colour, a mark, a
 * shape, a size or a surface, joined by plain particles. Any other word, such
 * as a condition name, a confirmation or a cause, makes the whole phrase
 * unreadable. This is an allowlist, so a condition name nobody listed is
 * rejected because it is not a visible feature, not because it is known.
 */
const location = (
  '손 손등 손바닥 손가락 손톱 손목 손마디 마디 발 발등 발바닥 발가락 발톱 발목 발뒤꿈치 ' +
  '팔 팔꿈치 팔뚝 다리 무릎 종아리 정강이 허벅지 얼굴 이마 볼 뺨 코 콧등 턱 입 입가 ' +
  '입술 혀 잇몸 치아 목 어깨 가슴 배 등 허리 엉덩이 눈 눈가 눈꺼풀 눈썹 눈동자 흰자 귀 ' +
  '귓불 머리 두피 머리카락 피부 몸 옆구리 겨드랑이 관절'
).split(' ');
const colour = (
  '붉은 빨간 불그스름한 검붉은 푸른 파란 푸르스름한 노란 누런 노르스름한 흰 하얀 검은 까만 ' +
  '거무스름한 갈색 보라 보랏빛 분홍 회색 초록 주황 자주 붉어진 빨개진 연한 진한 옅은 짙은 ' +
  '색 빛 색깔'
).split(' ');
const feature = (
  '자국 반점 점 얼룩 무늬 부위 부분 상처 딱지 물집 흉터 각질 갈라짐 갈라진 부기 붓기 ' +
  '부은 부어오른 멍 긁힌 긁힘 주름 털 혹 돌기 변색 윤기 건조함 건조한 표면 모양 크기 ' +
  '가장자리 경계 선 줄 띠 덩어리 알갱이 비늘 껍질 패인 튀어나온 벗겨진 벗겨짐 거친 매끈한 ' +
  '둥근 동그란 타원형 뾰족한 불규칙한 작은 큰 넓은 좁은 긴 짧은 얇은 두꺼운 뚜렷한 흐린 ' +
  '희미한 촉촉한 번들거리는 퍼진 모인 흩어진 솟은 볼록한 오목한 모습'
).split(' ');
const placement = (
  '여러 군데 한쪽 양쪽 왼쪽 오른쪽 위쪽 아래쪽 가운데 주변 안쪽 바깥쪽 근처 일부 전체 ' +
  '약간 살짝 다소 곳 쪽 위 아래 옆 사이 끝'
).split(' ');
const particle =
  '의 에 에서 과 와 및 이 가 을 를 로 으로 도 만 또는 있는 없는'.split(' ');
const visible = new Set([...colour, ...feature]);
const pieces = [...location, ...colour, ...feature, ...placement, ...particle];
const longest = Math.max(...pieces.map(piece => piece.length));
const vocabulary = new Set(pieces);

/** True when the word splits wholly into vocabulary pieces. */
function builtFromVocabulary(word: string): boolean {
  const reach = [true, ...Array<boolean>(word.length).fill(false)];
  for (let end = 1; end <= word.length; end += 1)
    for (let size = 1; size <= Math.min(longest, end); size += 1)
      if (reach[end - size] && vocabulary.has(word.slice(end - size, end))) {
        reach[end] = true;
        break;
      }
  return reach[word.length]!;
}

/** Whole-phrase judgement: every word is visible vocabulary, and at least one
 * word names a colour or a visible feature, not only a place on the body. */
export function isVisibleFeaturePhrase(value: string) {
  const words = value
    .trim()
    .split(/[\s,.()]+/u)
    .filter(Boolean);
  return (
    words.length > 0 &&
    words.length <= 12 &&
    words.every(builtFromVocabulary) &&
    words.some(word => [...visible].some(piece => word.includes(piece)))
  );
}
