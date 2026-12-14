import { koreanSubjectName } from '../koreanSubjectName';

test.each([
  ['오롯', '오롯이'],
  ['까망이', '까망이가'],
  ['오롯!', '오롯!이'],
  ['AI', 'AI가'],
  ['Alex', 'Alex가'],
  ['Sam', 'Sam이'],
  ['Assistant 3', 'Assistant 3이'],
  ['Assistant 2', 'Assistant 2가'],
])('preserves %s and adds its subject particle', (name, expected) => {
  expect(koreanSubjectName(name)).toBe(expected);
});
