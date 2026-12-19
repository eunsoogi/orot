import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';

test.each([
  ['합성 광휘 음료 X3,2, 200mL', '합성 광휘 음료 X3,2'],
  ['합성 광휘 음료 X3.2, 200mL', '합성 광휘 음료 X3.2'],
  ['합성 광휘 음료 Ｘ３，２, ２００ｍＬ', '합성 광휘 음료 Ｘ３，２'],
  ['합성 광휘 음료 ３，２', '합성 광휘 음료'],
  ['합성 광휘 음료 ３，２ｍＬ', '합성 광휘 음료'],
  ['합성 광휘 음료 3,2', '합성 광휘 음료'],
  ['합성 광휘 음료 3,2mL', '합성 광휘 음료'],
  ['합성 광휘 음료 200㎖', '합성 광휘 음료'],
  ['합성 광휘 음료 X3,2, 200㎖', '합성 광휘 음료 X3,2'],
  ['합성 번호250', '합성 번호250'],
  ['김치찌개, 2인분', '김치찌개'],
  ['김치찌개, 두부', '김치찌개'],
])(
  'keeps product marks but not serving or ingredient text in %s',
  (reply, name) => {
    expect(parseMealMenuRecognitionReply(reply)).toEqual({
      status: 'names',
      names: [name],
    });
  },
);

test.each([
  ['합성 광휘 음료 x 3', '합성 광휘 음료'],
  ['합성 광휘 음료 Ｘ　３', '합성 광휘 음료'],
  ['합성 광휘 음료 X', '합성 광휘 음료 X'],
  ['합성 광휘 음료 X318', '합성 광휘 음료 X318'],
  ['합성 광휘 음료 x318', '합성 광휘 음료 x318'],
  ['합성 광휘 음료 X318 x 3', '합성 광휘 음료 X318'],
  ['합성 광휘 음료 X318 125g x5', '합성 광휘 음료 X318'],
  ['합성 광휘 음료 X (라벨) 3', '합성 광휘 음료 X'],
])(
  'removes a complete multiplier, not a literal series suffix: %s',
  (reply, name) => {
    expect(parseMealMenuRecognitionReply(reply)).toMatchObject({
      status: 'names',
      names: [name],
    });
  },
);

test.each([
  ['합성 광휘 음료 X 3.2', '합성 광휘 음료 X 3.2'],
  ['합성 광휘 음료 X 3,2', '합성 광휘 음료 X 3,2'],
  ['합성 광휘 음료 Ｘ ３．２', '합성 광휘 음료 Ｘ ３．２'],
  ['합성 광휘 음료 3.2', '합성 광휘 음료'],
  ['합성 광휘 음료 X 3.2 200mL', '합성 광휘 음료 X 3.2'],
])(
  'keeps a literal spaced decimal series instead of bare quantity: %s',
  (reply, name) => {
    expect(parseMealMenuRecognitionReply(reply)).toEqual({
      status: 'names',
      names: [name],
    });
  },
);
