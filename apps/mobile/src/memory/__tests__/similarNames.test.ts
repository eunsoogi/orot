import { removalInMessage } from '../conversationChangeRequest';
import { matchTarget, textToKeep } from '../conversationChangeText';
import { saysTheSame } from '../statementMeaning';

const illnesses =
  '위염이 위암이 간염이 간암이 간경화가 폐렴이 폐암이 감기가 감염이 통풍이 중풍이 빈혈이 빈맥이 요로감염이 요로결석이 고혈압이 저혈압이 치주염이 치은염이 심근염이 심근경색이 뇌전증이 뇌종양이 우울증이 조울증이 당뇨가 당뇨병이 이명이 난청이 비염이 비만이';
const medicines =
  '암로디핀을 암브록솔을 로수바스타틴을 로바스타틴을 글리메피리드를 글리피지드를 페니실린을 페니실라민을 와파린을 헤파린을 인슐린을 리튬을 리도카인을 오메프라졸을 에스오메프라졸을 아연을 엽산을 졸피뎀을 졸로푸트를 메트로프롤롤을 메토트렉세이트를 레보티록신을 레보플록사신을';
const pairs = (names: string, verb: string) => {
  const all = names.split(' ');
  return all.flatMap(one =>
    all
      .filter(other => other !== one)
      .map(other => [one, other].map(name => `${name} ${verb}`)),
  );
};
const ownName = (fact: string) => fact.split(' ')[0]!.slice(0, -1);

test.each([
  ['illnesses', pairs(illnesses, '있어요.')],
  ['medicines', pairs(medicines, '먹어요.')],
  [
    'names of several words',
    [
      ['1형 당뇨가 있어요.', '2형 당뇨가 있어요.'],
      ['A형 간염이 있어요.', 'B형 간염이 있어요.'],
      ['비타민 C를 먹어요.', '비타민 D를 먹어요.'],
      ['목 디스크가 있어요.', '허리 디스크가 있어요.'],
    ],
  ],
])('no two %s are taken for each other', (_, all) => {
  const mixed = all.filter(([fact, other]) => {
    const said = `저는 ${fact}`;
    const items = [{ id: 'a', text: said }];
    const name = other!.replace(/[이가을를] \S+$/u, '');
    const asked = removalInMessage(`${name} 기억 지워 줘.`, items[0], items);
    return (
      saysTheSame(said, other!) ||
      textToKeep(
        { item: 'memory', action: 'save', from: fact, text: other },
        said,
      ) !== said ||
      matchTarget(items, { words: name }) !== undefined ||
      asked !== 'other'
    );
  });
  expect(mixed).toEqual([]);
});

test('each of them is still kept in a short sentence and removed by its name', () => {
  const facts = [
    ...illnesses.split(' ').map(name => `${name} 있어요.`),
    ...medicines.split(' ').map(name => `${name} 먹어요.`),
  ];
  const refused = facts.filter(fact => {
    const said = `저는 ${fact}`;
    const items = facts.map(text => ({ id: text, text }));
    const item = matchTarget(items, { words: ownName(fact) });
    return (
      textToKeep(
        { item: 'memory', action: 'save', from: fact, text: fact },
        said,
      ) !== fact ||
      typeof item !== 'object' ||
      item.id !== fact ||
      removalInMessage(`${ownName(fact)} 기억 지워 줘.`, item, items) !==
        'named'
    );
  });
  expect(refused).toEqual([]);
});
