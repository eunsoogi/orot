import { overviewProfileReply } from './overviewProfileReply';

const initialResponse = {
  callId: 'current-opening',
  text: 'An opening response',
};

test('only a reviewed opening in the current eligible pending turn is visible', () => {
  expect(overviewProfileReply({ initialResponse }, true)).toBe(
    'An opening response',
  );
  expect(overviewProfileReply(null, true)).toBeUndefined();
  expect(overviewProfileReply({ initialResponse }, false)).toBeUndefined();
  expect(
    overviewProfileReply({ initialResponse, withholdHealthBody: true }, true),
  ).toBeUndefined();
  expect(
    overviewProfileReply(
      { initialResponse: { ...initialResponse, source: 'receipt' } },
      true,
    ),
  ).toBeUndefined();
});
