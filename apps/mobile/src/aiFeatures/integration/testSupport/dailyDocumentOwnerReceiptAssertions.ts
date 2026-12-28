import { dailyOfferedTools } from './dailyOfferedReads';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';

const health = {
  id: 'lookup-1',
  name: 'local-health-context',
  arguments: { topics: ['measurements'] },
};
const personal = {
  id: 'lookup-2',
  name: 'local-personal-records',
  arguments: { query: 'appointment' },
};

function checkedAliases(request: LanguageModelRequest, index: number) {
  const user = request.messages.find(
    message =>
      message.role === 'user' &&
      typeof message.content === 'string' &&
      message.content.includes('"facts"'),
  );
  if (user?.role !== 'user' || typeof user.content !== 'string')
    throw new Error('Missing checked Daily facts.');
  const { facts } = JSON.parse(user.content) as {
    facts: { index: number; evidenceIds?: string[] }[];
  };
  const aliases = facts.find(fact => fact.index === index)?.evidenceIds;
  expect(aliases).toHaveLength(1);
  return aliases;
}

export function expectDailyOwnerScopeDenial(
  request: LanguageModelRequest,
  supplement: string,
) {
  const wire = serializeAppleRequest(request);
  const id = 'synthetic-call';
  const reason = 'requested_window_outside_daily_report_window';
  expect(wire.nativeToolCalls).toEqual([
    { id, name: 'local-health-context', arguments: { days: 7 } },
  ]);
  expect(wire.nativeToolResults).toMatchObject([
    {
      toolCallId: id,
      result: {
        evidenceIds: [],
        coverage: [
          { sourceKind: 'personal_record', returnedCount: 0, gaps: [reason] },
        ],
        readMetadata: {
          items: [],
          status: 'out_of_window',
          reason,
          authorizedWindow: {
            localDate: '2035-01-01',
            timeZone: 'UTC',
            fromInclusive: '2035-01-01T00:00:00.000Z',
            toExclusive: '2035-01-01T12:00:00.000Z',
          },
        },
      },
    },
  ]);
  expect(wire.prompt).not.toContain(supplement);
}

export function expectDailyOwnerReadReceipts(
  requests: readonly LanguageModelRequest[],
  heart: number,
  plan: number,
  appointmentId: string,
) {
  const beforePersonal = serializeAppleRequest(requests[3]!);
  expect(beforePersonal.nativeToolCalls).toEqual([health]);
  expect(
    beforePersonal.nativeToolResults.map(receipt => receipt.toolCallId),
  ).toEqual([health.id]);
  const final = requests[4]!;
  const wire = serializeAppleRequest(final);
  expect(wire.toolNames).toEqual(
    dailyOfferedTools.filter(name => name !== 'local-medical-documents'),
  );
  expect(wire.nativeToolCalls).toEqual([health, personal]);
  expect(wire.nativeToolResults).toMatchObject([
    {
      toolCallId: health.id,
      result: {
        evidenceIds: checkedAliases(final, heart),
        coverage: [{ returnedCount: 1 }],
      },
    },
    {
      toolCallId: personal.id,
      result: {
        evidenceIds: checkedAliases(final, plan),
        coverage: [{ returnedCount: 1 }],
      },
    },
  ]);
  expect(JSON.stringify(wire.nativeToolResults)).not.toContain(appointmentId);
}
