import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  classifyPagedArtifactRead,
  pagedArtifactSourceReader,
  rejectsPagedArtifactRequest,
} from '../pagedArtifactPresentation';

const expected = { revision: 'synthetic-revision' };
const detail = { metadata: expected, sourceStatus: 'current' };

test('reports missing and preserves an exact available result by identity', () => {
  expect(classifyPagedArtifactRead(undefined, expected, 'current')).toEqual({
    status: 'missing',
  });
  const result = classifyPagedArtifactRead(detail, expected, 'current');
  expect(result.status).toBe('available');
  if (result.status === 'available') expect(result.current).toBe(detail);
});

test.each([
  [{ revision: 'synthetic-other' }, 'current'],
  [expected, 'unknown'],
])(
  'maps nonmatching revision or status to the same changed protocol',
  (metadata, sourceStatus) => {
    expect(
      classifyPagedArtifactRead(
        { metadata, sourceStatus },
        expected,
        'current',
      ),
    ).toEqual({
      status: 'changed',
    });
  },
);

test('compares revisions before inspecting source status', () => {
  const sourceStatus = jest.fn(() => 'current');
  const other = {
    metadata: { revision: 'synthetic-other' },
    get sourceStatus() {
      return sourceStatus();
    },
  };
  expect(classifyPagedArtifactRead(other, expected, 'current')).toEqual({
    status: 'changed',
  });
  expect(sourceStatus).not.toHaveBeenCalled();
});

test('a caller-owned read sees the same signal and projects only an admitted revision', async () => {
  const controller = new AbortController();
  const project = jest.fn(() => {
    throw new Error('Projection must not run for a missing or changed item.');
  });
  const read = jest.fn(async (_signal: AbortSignal) => ({
    metadata: expected,
    sourceStatus: 'stale',
  }));
  const readSource = pagedArtifactSourceReader(
    read,
    expected,
    'current',
    project,
  );
  await expect(readSource(controller.signal)).resolves.toEqual({
    status: 'changed',
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(controller.signal);
  expect(project).not.toHaveBeenCalled();
});

test('the paged scope bounds remain independent of the selected artifact presentation', () => {
  const request: Parameters<EvidenceSearchTool['search']>[0] = {
    operationRunId: 'synthetic-run',
    operationKey: 'synthetic-step',
    allowedScope: { sourceKinds: ['generated_artifact'] },
    input: { query: 'fixture query' },
    resultLimit: 8,
    maxPayloadBytes: 2048,
    signal: new AbortController().signal,
  };
  expect(rejectsPagedArtifactRequest(request)).toBe(false);
  for (const [resultLimit, maxPayloadBytes] of [
    [0, 2048],
    [9, 2048],
    [1, 2047],
    [1.5, 2048],
  ])
    expect(
      rejectsPagedArtifactRequest({ ...request, resultLimit, maxPayloadBytes }),
    ).toBe(true);
  expect(
    rejectsPagedArtifactRequest({
      ...request,
      allowedScope: { ...request.allowedScope, sourceIds: [] },
    }),
  ).toBe(true);
  expect(
    rejectsPagedArtifactRequest({
      ...request,
      allowedScope: { sourceKinds: ['personal_record'] },
    }),
  ).toBe(true);
  expect(
    rejectsPagedArtifactRequest({
      ...request,
      executionLimits: 'unbounded',
      maxPayloadBytes: 0,
    }),
  ).toBe(false);
  expect(
    rejectsPagedArtifactRequest({
      ...request,
      executionLimits: 'unbounded',
      resultLimit: 9,
    }),
  ).toBe(true);
});
