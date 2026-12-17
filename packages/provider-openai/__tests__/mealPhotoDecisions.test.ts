import { prepareMealPhotoDecisions } from '../src/mealPhotoDecisions';
const model = 'gpt-6-luna';
const sample = '/9j/4AA=';
const choice = (name: string, value: string) => ({ name, type: 'choice', choice: value });

test('isolates one inline normalized image per named closed question', () => {
  const item = prepareMealPhotoDecisions([sample, '/9j/5AA='])!;
  const request = JSON.parse(item.body);
  expect(request.model).toBe(model);
  expect(request.questions).toMatchObject([
    {
      name: 'photo-1',
      type: 'choice',
      instructions: [
        expect.objectContaining({ type: 'input_text' }),
        { type: 'input_image', image_url: 'data:image/jpeg;base64,' + sample },
      ],
      choices: [{ value: 'food' }, { value: 'other' }, { value: 'unsure' }],
    },
    {
      name: 'photo-2',
      type: 'choice',
      instructions: [
        expect.objectContaining({ type: 'input_text' }),
        { type: 'input_image', image_url: 'data:image/jpeg;base64,/9j/5AA=' },
      ],
    },
  ]);
  expect(
    item.parse({ model, answers: [choice('photo-2', 'other'), choice('photo-1', 'food')] }),
  ).toEqual({ status: 'complete', decisions: ['food', 'other'] });
});

test('rejects invalid source or count before encoding', () => {
  for (const photos of [
    [],
    ['https://example.net/photo.jpg'],
    ['aGVsbG8='],
    [sample, sample, sample, sample],
  ]) {
    expect(prepareMealPhotoDecisions(photos)).toBeUndefined();
  }
});

test('rejects duplicates, wrong route/slot/label, and keeps actual refusals distinct', () => {
  const item = prepareMealPhotoDecisions([sample, sample])!;
  for (const body of [
    { model: 'gpt-6-sol', answers: [choice('photo-1', 'food'), choice('photo-2', 'other')] },
    { model, answers: [choice('photo-1', 'other'), choice('photo-1', 'unsure')] },
    { model, answers: [choice('photo-1', 'food'), choice('asset-local-id-not-admitted', 'food')] },
    { model, answers: [choice('photo-1', 'banana'), choice('photo-2', 'food')] },
    { model, answers: [choice('photo-1', 'food')] },
  ])
    expect(item.parse(body)).toEqual({ status: 'invalid' });
  expect(
    item.parse({
      model,
      answers: [choice('photo-1', 'food'), { type: 'refusal', name: 'photo-2' }],
    }),
  ).toEqual({ status: 'refused' });
});
