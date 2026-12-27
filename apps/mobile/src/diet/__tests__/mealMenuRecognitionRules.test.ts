import { MEAL_LIMITS, newMealFromPhotos } from '@orot/domain';
import { renameMenuItem, manualMenuItem } from '../mealEdits';
import { fillRecognizedMenu } from '../mealMenuAutoFill';
import {
  MEAL_MENU_RECOGNITION_PROMPT,
  parseMealMenuRecognitionReply,
} from '../mealMenuRecognitionResponse';
import {
  boundRecognitionPhotos,
  planMealMenuRecognitionPhotos,
} from '../mealMenuRecognitionPhotos';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { bytes as nodeBytes } from '../testSupport/mealMenuRecognitionTestSupport';

/** Synthetic replies and meals only. */
const now = '2026-12-07T06:00:00.000Z';
const meal = newMealFromPhotos('meal-1', [preparedPhoto('a')], now);

describe('reply parsing keeps food names only', () => {
  test('one name per line, list markers removed, repeated names merged, at most 8', () => {
    const reply = [
      '1. 김치찌개',
      '2) 공기밥',
      '- 계란말이',
      '• 김치 찌개',
      '* 배추김치',
      '멸치볶음',
      '시금치나물',
      '두부조림',
      '잡채',
      '불고기',
    ].join('\n');
    expect(parseMealMenuRecognitionReply(reply)).toEqual({
      status: 'names',
      names: [
        '김치찌개',
        '공기밥',
        '계란말이',
        '배추김치',
        '멸치볶음',
        '시금치나물',
        '두부조림',
        '잡채',
      ],
    });
  });

  test('calories, nutrients, amounts and judgments mixed into a line are dropped', () => {
    const reply = [
      '김치찌개 - 450kcal',
      '공기밥 (약 300칼로리)',
      '된장국: 나트륨 높음',
      '계란말이, 200g',
      '제육볶음 1인분',
    ].join('\n');
    expect(parseMealMenuRecognitionReply(reply)).toEqual({
      status: 'names',
      names: ['김치찌개', '공기밥', '된장국', '계란말이', '제육볶음'],
    });
  });

  test('recipe terms guide the local lookup without retaining nutrient commentary', () => {
    expect(
      parseMealMenuRecognitionReply(
        [
          '된장국: 나트륨 높음',
          '볶음밥: 지방 10g',
          '아이스 커피 (바닐라)',
          '김밥: 참치',
          '샐러드: 당류 낮음 사과',
        ].join('\n'),
      ),
    ).toEqual({
      status: 'names',
      names: ['된장국', '볶음밥', '아이스 커피', '김밥', '샐러드'],
      catalogHints: { '아이스 커피': '아이스 커피 바닐라', 김밥: '김밥 참치' },
    });
  });

  test.each([
    ['empty', ''],
    ['nothing', null],
    ['none', '없음'],
    ['refusal', '죄송하지만 이 사진에서는 음식을 찾을 수 없습니다.'],
    ['prose', 'This photo does not show any food.'],
  ])('%s is "not found"', (_name, reply) => {
    expect(parseMealMenuRecognitionReply(reply)).toEqual({
      status: 'not_found',
    });
  });

  test('lines with no name of the expected shape are a format error', () => {
    expect(parseMealMenuRecognitionReply('{"menu": 12}\n---\n1234')).toEqual({
      status: 'invalid_response',
    });
    expect(parseMealMenuRecognitionReply('가'.repeat(61))).toEqual({
      status: 'invalid_response',
    });
  });

  test.each([
    ['a Korean heading', '사진 속 음식:\n- 김치찌개\n- 밥', ['김치찌개', '밥']],
    [
      'an English heading',
      'Here are the foods:\n- Kimchi stew\n- Rice',
      ['Kimchi stew', 'Rice'],
    ],
    ['JSON on one line', '{"menus": ["김치찌개", "밥"]}', ['김치찌개', '밥']],
    [
      'JSON with response metadata',
      '{"status":"success","menus":["김치찌개","비타500"],"notes":["ignored"]}',
      ['김치찌개', '비타500'],
    ],
    ['JSON with one menu name', '{"menu":"밥"}', ['밥']],
    [
      'JSON over lines',
      '{\n  "menus": [\n    "김치찌개",\n    "밥"\n  ]\n}',
      ['김치찌개', '밥'],
    ],
    ['a JSON array', '["김치찌개", "밥"]', ['김치찌개', '밥']],
    [
      'digits in a name',
      '비타500\n칠성사이다\n콜라 500ml\n밥 2',
      ['비타500', '칠성사이다', '콜라', '밥'],
    ],
  ])('%s gives only the food names', (_name, reply, names) => {
    expect(parseMealMenuRecognitionReply(reply)).toEqual({
      status: 'names',
      names,
    });
  });

  test('markup and data structure never become a name', () => {
    for (const reply of [
      '<script>alert(1)</script>',
      '<b>김치찌개</b>',
      'name = 김치찌개',
      '# 김치찌개',
      '{"menus": [{"name": "밥"}]}',
      '{"menus": ["김치찌개", ',
      '{"status":"success","notes":["ignored"]}',
      '{"menus":null,"status":"success"}',
      '김치\\찌개',
    ])
      expect(parseMealMenuRecognitionReply(reply)).toEqual({
        status: 'invalid_response',
      });
    expect(parseMealMenuRecognitionReply('Here are the foods:')).toEqual({
      status: 'not_found',
    });
    expect(
      parseMealMenuRecognitionReply('{"menus":[],"status":"success"}'),
    ).toEqual({ status: 'not_found' });
  });

  test('the fixed instruction asks for names only and carries no personal data', () => {
    expect(MEAL_MENU_RECOGNITION_PROMPT).toContain('음식의 이름만');
    expect(MEAL_MENU_RECOGNITION_PROMPT).not.toMatch(
      /\d{1,2}:\d{2}|아침|점심|저녁|인원|\d+명/u,
    );
  });
});

describe('automatic fill', () => {
  test('adds new names as AI items with unknown nutrition and keeps existing items', () => {
    const typed = { ...meal, menuItems: [manualMenuItem('김치 찌개')] };
    const fill = fillRecognizedMenu(
      typed,
      ['김치찌개', '공기밥', 'Salad', 'salad'],
      now,
    );
    expect(fill.added).toEqual(['공기밥', 'Salad']);
    expect(fill.meal.menuItems[0]).toEqual(typed.menuItems[0]);
    expect(fill.meal.menuItems.slice(1)).toEqual([
      { ...manualMenuItem('공기밥'), nameSource: 'ai' },
      { ...manualMenuItem('Salad'), nameSource: 'ai' },
    ]);
    for (const item of fill.meal.menuItems.slice(1)) {
      expect(item.nutritionSource).toBeNull();
      expect(
        Object.values(item.nutrientsPerServing).every(value => value === null),
      ).toBe(true);
    }
  });

  test('a repeated lookup adds nothing twice and leaves the meal untouched', () => {
    const first = fillRecognizedMenu(meal, ['김치찌개'], now).meal;
    const again = fillRecognizedMenu(
      first,
      ['김치찌개', '김치 찌개'],
      '2026-12-07T07:00:00.000Z',
    );
    expect(again.added).toEqual([]);
    expect(again.meal).toBe(first);
  });

  test('stops at 12 items and counts the names left out', () => {
    const full = {
      ...meal,
      menuItems: Array.from(
        { length: MEAL_LIMITS.menuItemsPerMeal - 1 },
        (_, i) => manualMenuItem(`메뉴${i}`),
      ),
    };
    const fill = fillRecognizedMenu(full, ['김밥', '라면', '떡볶이'], now);
    expect(fill.added).toEqual(['김밥']);
    expect(fill.overflow).toBe(2);
    expect(fill.meal.menuItems).toHaveLength(MEAL_LIMITS.menuItemsPerMeal);
  });

  test("renaming an AI item makes it the person's own name", () => {
    const filled = fillRecognizedMenu(meal, ['김치찌개'], now).meal;
    const renamed = renameMenuItem(filled, 0, '돼지김치찌개', now);
    expect(renamed).not.toBe('empty');
    expect(
      typeof renamed === 'object' && renamed.menuItems[0]!.nameSource,
    ).toBe('manual');
  });
});

describe('photos to send', () => {
  const jpeg = (size: number) => {
    const bytes = nodeBytes.alloc(size, 1);
    bytes[0] = 0xff;
    bytes[1] = 0xd8;
    bytes[2] = 0xff;
    return bytes.toString('base64');
  };

  test('every photo is planned in display order', () => {
    const photos = [4, 2, 0, 3, 1].map(order => ({
      id: `photo-${order}`,
      order,
    }));
    expect(planMealMenuRecognitionPhotos(photos)).toEqual({
      photoIds: ['photo-0', 'photo-1', 'photo-2', 'photo-3', 'photo-4'],
      photoCount: 5,
    });
  });

  test('keeps leading photos within 4MB and rejects anything that is not a bounded JPEG', () => {
    const big = jpeg(2 * 1024 * 1024 - 3);
    expect(boundRecognitionPhotos([big, big, big])).toHaveLength(2);
    expect(boundRecognitionPhotos([jpeg(30)])).toHaveLength(1);
    expect(boundRecognitionPhotos(['not-a-jpeg'])).toBeNull();
    // One malformed photo rejects the whole set; it is never skipped silently.
    expect(boundRecognitionPhotos([jpeg(30), 'not-a-jpeg'])).toBeNull();
    expect(boundRecognitionPhotos([])).toBeNull();
  });
});
