import { sourcesOpen } from '../../aiFeatures/integration/testSupport/sourcesOpen';
import type { EvidenceBatch } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  createSavedRecordingTranscriptTool,
  recordingChoiceByRequest,
} from '../savedRecordingTranscriptTool';
import { createSelectedRecordingTranscriptTool } from '../selectedRecordingTranscriptTool';
import {
  chosen,
  chosenTime,
  linkVisit,
  other,
  otherTime,
  removeRecording,
  transcripts,
  withSavedRecordings,
} from '../testSupport/savedRecordingFixture';

const request = (input: Record<string, string>) => ({
  operationRunId: 'test-run',
  operationKey: 'test-search',
  input: { query: 'synthetic transcript', ...input },
  resultLimit: 6,
  maxPayloadBytes: 8192,
  allowedScope: { sourceKinds: ['personal_record' as const] },
  signal: new AbortController().signal,
});

function reader(data: AiFeatureLocalData) {
  const registry = new LocalEvidenceReferenceRegistry();
  const tool = createSavedRecordingTranscriptTool(data, registry);
  return {
    registry,
    tool,
    ask: async (input: Record<string, string>) =>
      (await tool.search(request(input))) as EvidenceBatch,
  };
}
const listed = (batch: EvidenceBatch) =>
  batch.items.map(item => JSON.parse(item.content));
const gone = (gap: string) => ({
  items: [],
  coverage: [{ unavailable: true, returnedCount: 0, gaps: [gap] }],
});
const chosenCandidate = {
  type: 'saved_recording_candidate',
  title: '무릎 재활 상담',
  recordedAt: chosenTime,
  durationSeconds: 61,
};
const otherCandidate = {
  ...chosenCandidate,
  title: '정기 검진',
  recordedAt: otherTime,
};

test.each([
  ['title', { title: '재활 상담' }, chosen],
  ['title without spaces', { title: '무릎재활' }, chosen],
  ['title with a generic word', { title: '정기검진 녹음' }, other],
  ['date', { recordedAt: '2026-12-21' }, chosen],
  ['month and title', { recordedAt: '2026-12', title: '검진' }, other],
  ['clinic of the linked visit', { visit: '합성 내과' }, other],
  ['clinic said as a title', { title: '합성내과' }, other],
] as const)('reads the one recording named by %s', (_, input, id) =>
  withSavedRecordings(async (data, database) => {
    await linkVisit(database, other, {
      clinicLabel: '합성 내과',
      reason: '혈압',
    });
    const { ask } = reader(data);
    const batch = await ask(input);
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0]!.content).toContain(transcripts[id]);
    expect(JSON.stringify(batch)).not.toContain('audio-source');
    expect(JSON.stringify(batch)).not.toContain('합성 내과');
  }),
);

test('returns the same evidence as the composer picker', () =>
  withSavedRecordings(async data => {
    const picker = createSelectedRecordingTranscriptTool(
      data,
      new LocalEvidenceReferenceRegistry(),
      { sourceId: chosen, isCurrent: () => true },
    );
    const { ask } = reader(data);
    expect(await ask({ title: '무릎 재활 상담' })).toEqual(
      await picker.search(request({})),
    );
  }));

test('several matches return only what the picker shows, and no transcript', () =>
  withSavedRecordings(async data => {
    const read = jest.spyOn(data, 'readCandidates');
    const { ask, registry } = reader(data);
    const batch = await ask({});
    expect(listed(batch)).toEqual([chosenCandidate, otherCandidate]);
    expect(batch.coverage[0]!.gaps).toEqual([
      'saved_recording_choice_required',
    ]);
    expect(JSON.stringify(batch)).not.toMatch(
      /Synthetic transcript|audio-source/u,
    );
    expect(read).not.toHaveBeenCalled();
    expect(
      await sourcesOpen(registry, batch.items, new AbortController().signal),
    ).toBe(true);
  }));

test('the model cannot pick a candidate itself; the next request can', () =>
  withSavedRecordings(async data => {
    const read = jest.spyOn(data, 'readCandidates');
    const turns = recordingChoiceByRequest();
    const ask = async (id: string, input: Record<string, string>) =>
      (await createSavedRecordingTranscriptTool(
        data,
        new LocalEvidenceReferenceRegistry(),
        turns(id),
      ).search(request(input))) as EvidenceBatch;
    await ask('first', {});
    const answer = { title: '무릎 재활 상담', recordedAt: chosenTime };
    expect(listed(await ask('first', answer))).toHaveLength(2);
    expect(read).not.toHaveBeenCalled();
    const batch = await ask('second', answer);
    expect(batch.items[0]!.content).toContain(transcripts[chosen]);
  }));

test('a date the app cannot place asks instead of guessing', () =>
  withSavedRecordings(async data => {
    const batch = await reader(data).ask({
      title: '재활',
      recordedAt: '지난주 월요일',
    });
    expect(listed(batch)).toEqual([chosenCandidate]);
  }));

test('today and yesterday are resolved on the device', () =>
  withSavedRecordings(async data => {
    jest.useFakeTimers({
      now: new Date('2026-12-22T00:30:00'),
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'],
    });
    try {
      const batch = await reader(data).ask({ recordedAt: 'yesterday' });
      expect(batch.items[0]!.content).toContain(transcripts[chosen]);
      expect(await reader(data).ask({ recordedAt: 'today' })).toMatchObject(
        gone('saved_recording_not_found'),
      );
    } finally {
      jest.useRealTimers();
    }
  }));

test('a deleted recording is unavailable and retires its candidate', () =>
  withSavedRecordings(async (data, database) => {
    const { ask, registry } = reader(data);
    const batch = await ask({});
    await removeRecording(database, chosen);
    expect(
      await sourcesOpen(
        registry,
        [batch.items[0]!],
        new AbortController().signal,
      ),
    ).toBe(false);
    expect(await reader(data).ask({ title: '재활' })).toMatchObject(
      gone('saved_recording_not_found'),
    );
  }));

test('a recording without a transcript is unavailable, never empty', () =>
  withSavedRecordings(
    async data => {
      expect(await reader(data).ask({ title: '재활' })).toMatchObject(
        gone('saved_recording_transcript_unavailable'),
      );
    },
    { withoutTranscript: true },
  ));

test('stays inside the source and time limits of the request', () =>
  withSavedRecordings(async data => {
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = createSavedRecordingTranscriptTool(data, registry);
    const read = jest.spyOn(data, 'readCandidates');
    for (const scope of [
      { sourceIds: ['s99'] },
      {
        timeRange: {
          fromInclusive: '2020-01-01T00:00:00.000Z',
          toExclusive: '2020-01-02T00:00:00.000Z',
        },
      },
    ])
      expect(
        await tool.search({
          ...request({ title: '재활' }),
          allowedScope: { sourceKinds: ['personal_record'], ...scope },
        }),
      ).toMatchObject(gone('saved_recording_not_found'));
    expect(read).not.toHaveBeenCalled();
  }));

test('accepts only words, never a record ID or an empty request', () =>
  withSavedRecordings(async data => {
    const { tool } = reader(data);
    expect(tool.parseInput({ query: 'x', sourceId: chosen })).toBeUndefined();
    expect(tool.parseInput({ title: 'x' })).toBeUndefined();
    expect(tool.parseInput({ query: ' x ', title: '', visit: 'a' })).toEqual({
      query: 'x',
      visit: 'a',
    });
  }));
