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
