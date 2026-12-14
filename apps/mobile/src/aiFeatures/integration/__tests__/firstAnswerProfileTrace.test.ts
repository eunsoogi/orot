import {
  firstAnswerTiming,
  legacyToolOverlap,
  stageSpans,
} from '../testSupport/firstAnswerProfileTrace';

test('nested validation cannot consume the end of a data lookup', () => {
  const events = [
    { stage: 'data', outcome: 'started', at: 1 },
    { stage: 'data', outcome: 'context_started', at: 1.5 },
    { stage: 'validation', outcome: 'started', at: 2 },
    { stage: 'validation', outcome: 'completed', at: 3 },
    { stage: 'data', outcome: 'completed', at: 4 },
  ];
  expect(stageSpans(events, 'data')).toEqual([
    { name: 'data', start: 1, end: 4 },
  ]);
  expect(stageSpans(events, 'validation')).toEqual([
    { name: 'validation', start: 2, end: 3 },
  ]);
});

test('model waits, validation and nested writes are never added twice', () => {
  const ms = firstAnswerTiming(
    [
      { name: 'preparation', start: 0, end: 1 },
      { name: 'handling', start: 6, end: 10 },
      { name: 'model', start: 3, end: 5 },
      { name: 'tool:health-context', start: 1, end: 10 },
      { name: 'lookup:data', start: 2, end: 7 },
      { name: 'save:tool', start: 7, end: 9 },
      { name: 'tool_event_write_body', start: 8, end: 9 },
      { name: 'save:conversation', start: 10, end: 12 },
      { name: 'sql:read', start: 0, end: 6 },
    ],
    0,
    15,
    11,
  );
  expect(ms).toMatchObject({
    orot: 13,
    modelWait: 2,
    lookupValidation: 3,
    toolRoundTrip: 1,
    toolHandling: 1,
    localPreparation: 1,
    toolEventWrite: 2,
    toolWriteBody: 1,
    conversationSave: 2,
    presentation: 3,
    otherLocal: 0,
    sqlRead: 4,
  });
});

test('a warm-up outcome cannot stand in for a missing answer boundary', () => {
  expect(firstAnswerTiming([], 10, 20, 5).presentation).toBe(0);
  expect(firstAnswerTiming([], 10, 20, undefined).otherLocal).toBe(10);
});

test.each([
  [60, 0, 20],
  [55, 5, 25],
  [40, 10, 30],
] as const)(
  'data at %i ms overlaps the tool by %i ms and leaves %i ms',
  (at, overlap, remaining) => {
    const spans = [
      { name: 'model', start: 0, end: 20 },
      { name: 'model', start: 10, end: 30 },
      { name: 'tool:health-context', start: 30, end: 60 },
    ];
    const events = [
      { stage: 'data', outcome: 'started', at },
      { stage: 'data', outcome: 'completed', at: at + 10 },
    ];
    expect(legacyToolOverlap(spans, events, 0, 100)).toBe(overlap);
    const data = stageSpans(events, 'data').map(span => ({
      ...span,
      name: 'lookup:validation',
    }));
    const ms = firstAnswerTiming([...spans, ...data], 0, 100, 90);
    expect(ms).toMatchObject({
      modelWait: 30,
      orot: 70,
      lookupValidation: 10,
      toolRoundTrip: 30 - overlap,
      presentation: 10,
      localPreparation: 0,
      otherLocal: remaining,
    });
  },
);
