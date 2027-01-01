import '../../storage/testSupport/mockStoredSaveServices';
import { typedSave } from '../testSupport/typedStoredSave';

const visit = 'remember-visit-questions';
const moments = ['before the write', 'after the commit'] as const;

describe.each([
  ['of this conversation', false],
  ['of the stored history', true],
])('visit questions %s', (_, archived) => {
  test.each(
    moments.flatMap(moment =>
      (['another app', 'another screen'] as const).map(
        place => [place, moment] as const,
      ),
    ),
  )('are saved once with one line after leaving for %s %s', (place, moment) =>
    typedSave(
      visit,
      async save => {
        const left = jest.fn(save.leave[place]);
        save.during(moment, left);
        save.send();
        await save.settled(['done']);
        expect(left).toHaveBeenCalledTimes(1);
        expect(await save.rows()).toBe(1);
        expect(save.draft()).toBe('');
      },
      { archived },
    ),
  );
});

describe.each([
  ['remember-daily-report', false],
  ['remember-health-summary', false],
  ['remember-possibilities-report', false],
  [visit, false],
  [visit, true],
] as const)('typed %s, stored history: %s', (tool, archived) => {
  test('returns to the screen during the model check before the write', () =>
    typedSave(
      tool,
      async save => {
        save.during('before the write', () => {
          save.leave['another screen']();
          save.returnToScreen();
        });
        save.send();
        await save.settled(['done']);
        expect(await save.rows()).toBe(1);
        expect(save.draft()).toBe('');
      },
      { archived },
    ));

  test.each([
    ['writes something else', 'Something else', 'type'],
    ['attaches a photo', 'About this photo', 'attachPhoto'],
    ['sends the next message', '', 'sendNext'],
  ] as const)(
    'is saved once with one line when the person %s meanwhile',
    (_, draft, act) =>
      typedSave(
        tool,
        async save => {
          save.during('before the write', () => save[act](draft));
          save.send();
          await save.settled(['done']);
          expect(await save.rows()).toBe(1);
          expect(save.draft()).toBe(draft);
        },
        { archived },
      ),
  );
});

test('a save that fails leaves the text that the person wrote meanwhile', () =>
  typedSave('remember-daily-report', async save => {
    save.protection.mockImplementationOnce(async () => {
      save.type('Something else');
      return false;
    });
    save.send();
    await save.settled(['failed']);
    expect(await save.rows()).toBe(0);
    expect(save.draft()).toBe('Something else');
  }));
