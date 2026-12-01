import {
  acceptPossibilityCreation,
  armPossibilityAttempt,
  forwardPossibilityCreation,
  inheritLivePossibilityAttempt,
  storePossibilityOriginal,
} from '../possibilityOriginalReceipt';

const request = 'synthetic report';
const json = () => ({ scope: ['personal_record'], owner: { epoch: 1 } });
const result = { answer: 'synthetic validated body' };
const ranges = [
  [0, 2],
  [3, 5],
  [6, 8],
  [9, 11],
  [12, 14],
] as const;

test('only the equal live local normalization preserves the original attempt', () => {
  const source = json();
  const copy = json();
  const signal = new AbortController().signal;
  const attempt = armPossibilityAttempt(source, request);
  inheritLivePossibilityAttempt(source, copy, request, signal);

  const accepted = acceptPossibilityCreation(
    result,
    copy,
    request,
    result.answer,
    ranges,
  );
  const proved = forwardPossibilityCreation(result, accepted, attempt, true);
  expect(storePossibilityOriginal(proved, request, true)).toBeDefined();
  expect(JSON.stringify(copy)).toBe(JSON.stringify(json()));
  expect(JSON.stringify(source)).toBe(JSON.stringify(json()));
  expect(JSON.stringify(accepted)).toBe(JSON.stringify(result));
});

test('reconstructed, mismatched, or cancelled input cannot restore the live receipt', () => {
  const source = json();
  const controller = new AbortController();
  const attempt = armPossibilityAttempt(source, request);
  const cold = JSON.parse(JSON.stringify(source));
  const coldNormalized = json();
  const spoof = { ...json(), 'fresh-possibility-execution': { request } };
  const spoofNormalized = JSON.parse(JSON.stringify(spoof));
  const changed = { ...json(), owner: { epoch: 2 } };
  const wrongRequest = json();
  const retired = json();
  inheritLivePossibilityAttempt(
    cold,
    coldNormalized,
    request,
    controller.signal,
  );
  inheritLivePossibilityAttempt(
    spoof,
    spoofNormalized,
    request,
    controller.signal,
  );
  inheritLivePossibilityAttempt(source, changed, request, controller.signal);
  inheritLivePossibilityAttempt(
    source,
    wrongRequest,
    'other request',
    controller.signal,
  );
  controller.abort();
  inheritLivePossibilityAttempt(source, retired, request, controller.signal);

  for (const context of [
    coldNormalized,
    spoofNormalized,
    changed,
    wrongRequest,
    retired,
  ]) {
    const accepted = acceptPossibilityCreation(
      result,
      context,
      request,
      result.answer,
      ranges,
    );
    const outcome = forwardPossibilityCreation(result, accepted, attempt, true);
    expect(storePossibilityOriginal(outcome, request)).toBeUndefined();
  }
});

test('a genuine validation cannot be forwarded by another app attempt', () => {
  const first = json();
  const second = json();
  armPossibilityAttempt(first, request);
  const anotherAttempt = armPossibilityAttempt(second, request);
  const accepted = acceptPossibilityCreation(
    result,
    first,
    request,
    result.answer,
    ranges,
  );
  const mismatch = forwardPossibilityCreation(
    result,
    accepted,
    anotherAttempt,
    true,
  );
  expect(storePossibilityOriginal(mismatch, request)).toBeUndefined();
});
