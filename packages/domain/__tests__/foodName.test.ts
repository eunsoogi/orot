import { normalizeFoodName } from '../src';

/** The comparison key follows the bundled nutrition reference search rules (#3224). */
describe('normalizeFoodName', () => {
  it.each([
    ['돼지고기 김치찌개(국)', '돼지고기김치찌개'],
    ['돼지고기(국내산(냉장)) 김치찌개', '돼지고기김치찌개'],
    ['돼지고기-김치찌개', '돼지고기김치찌개'],
    ['김치찌개{매운맛}', '김치찌개'],
    ['김치찌개[1인분]', '김치찌개'],
    ['ＡＢＣ 라면', 'abc라면'],
    ['﻿김치_찌개!', '김치찌개'],
    ['(괄호만)', '괄호만'],
    ['---', ''],
    ['()', ''],
  ])('%s → %s', (name, expected) => {
    expect(normalizeFoodName(name)).toBe(expected);
  });
});
