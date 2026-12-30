import { disclosureFor } from '../../../agent/execution/useModelSettingsReview';
import { t } from '../../../i18n';
import { classifyCalendarEvents } from '../../../medicalAppointments/classificationWorkflow';
import {
  event,
  input,
} from '../../../medicalAppointments/testSupport/classificationWorkflowTestFixtures';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import type { ApiKeyProviderDescriptor } from '../apiKeyProviderTypes';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';

const allowedEventKeys = [
  'candidateId',
  'endsAt',
  'isAllDay',
  'startsAt',
  'timeZone',
  'title',
];

/** Calendar events as the OS may hand them over, with fields that must stay local. */
const withPrivateFields = (index: number) =>
  ({
    ...event(index),
    notes: `private-notes-marker-${index}`,
    location: `private-location-marker-${index}`,
  }) as ReturnType<typeof event>;

/** Every JSON object carried as a string anywhere in the vendor request body. */
function embeddedJson(value: unknown): unknown[] {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === 'object' && parsed !== null
        ? [parsed, ...embeddedJson(parsed)]
        : [];
    } catch {
      return [];
    }
  }
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(embeddedJson);
}

const candidateIds = ['calendar-candidate-1', 'calendar-candidate-2'];

function result(decisions: readonly string[]) {
  return JSON.stringify({
    type: 'result',
    value: {
      classifications: candidateIds.map((candidateId, index) => ({
        candidateId,
        decision: decisions[index],
      })),
    },
    citations: candidateIds,
  });
}

/** Vendor reply envelopes carrying one text part; no real network or model. */
function reply(descriptor: ApiKeyProviderDescriptor, text: string) {
  const json =
    descriptor.id === 'anthropic-api'
      ? {
          type: 'message',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text }],
        }
      : {
          candidates: [
            { finishReason: 'STOP', content: { parts: [{ text }] } },
          ],
        };
  return { status: 200, json };
}

function run(
  descriptor: ApiKeyProviderDescriptor,
  http: ReturnType<typeof syntheticApiHttp>,
  authorize: () => Promise<'authorized' | 'renewal_required'> = async () =>
    'authorized',
) {
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    modelId: 'synthetic-model',
    catalogModel: {
      id: 'synthetic-model',
      displayName: 'Synthetic Model',
      reportOutputMaximum: 23456,
    },
    modelDisplayName: 'Synthetic Model',
    requestKey: async () => 'synthetic-shared-key-123',
    transport: http.transport,
  });
  const events = [withPrivateFields(0), withPrivateFields(1)];
  return classifyCalendarEvents(
    input(events, {
      provider,
      modelId: 'synthetic-model',
      recipient: descriptor.recipient,
      consent: { authorize },
    }),
  );
}

describe.each(
  apiKeyProviders.map(descriptor => [descriptor.id, descriptor] as const),
)('Calendar classification through %s', (_id, descriptor) => {
  it('classifies a valid structured reply and sends only event titles and times', async () => {
    const http = syntheticApiHttp(
      reply(descriptor, result(['medical_medium', 'non_medical_low'])),
    );

    const outcome = await run(descriptor, http);

    expect(outcome.status).toBe('complete');
    expect(outcome.candidates.map(value => value.classification)).toEqual([
      'medical',
      'non_medical',
    ]);
    expect(http.requests).toHaveLength(1);
    const body = http.requests[0]?.body ?? '';
    expect(body).toContain('치과 진료');
    expect(body).toContain('2035-06-01T09:00:00.000Z');
    expect(body).not.toContain('private-calendar-id');
    expect(body).not.toContain('recurrenceRules');
    expect(body).not.toContain('occurrenceDate');
    expect(body).not.toMatch(/private-(notes|location)-marker/);
    const payloads = embeddedJson(JSON.parse(body)).filter(
      (value): value is { candidates: { event: object }[] } =>
        Array.isArray((value as { candidates?: unknown }).candidates),
    );
    expect(payloads).toHaveLength(1);
    expect(payloads[0]!.candidates).toHaveLength(2);
    for (const candidate of payloads[0]!.candidates)
      expect(Object.keys(candidate.event).sort()).toEqual(allowedEventKeys);
  });

  it('does not apply a schema-valid reply that repeats a candidate', async () => {
    const repeated = reply(
      descriptor,
      JSON.stringify({
        type: 'result',
        value: {
          classifications: [candidateIds[0], candidateIds[0]].map(
            candidateId => ({ candidateId, decision: 'medical_medium' }),
          ),
        },
        citations: candidateIds,
      }),
    );
    const http = syntheticApiHttp(repeated, repeated, repeated);

    const outcome = await run(descriptor, http);

    expect(outcome.status).not.toBe('complete');
    expect(outcome.candidates.map(value => value.classification)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('does not apply a reply that breaks the result schema', async () => {
    const invalid = reply(descriptor, result(['medical', 'appointment']));
    // One correction retry may follow the first invalid reply.
    const http = syntheticApiHttp(invalid, invalid, invalid);

    const outcome = await run(descriptor, http);

    expect(outcome.status).not.toBe('complete');
    expect(outcome.candidates.map(value => value.status)).toEqual([
      'unclassified',
      'unclassified',
    ]);
    expect(
      outcome.candidates.every(value => value.classification === undefined),
    ).toBe(true);
  });

  it('names the vendor and only event title and time in the review', () => {
    const summary = disclosureFor(
      'calendar',
      {
        provider: { id: descriptor.id } as never,
        modelId: 'synthetic-model',
        displayName: 'Synthetic model',
        privacyBoundary: 'selected-context-remote',
        availability: { status: 'available' },
      },
      undefined,
      undefined,
      false,
    )!;
    expect(summary.providerId).toBe(descriptor.id);
    expect(summary.recipient).toBe(descriptor.recipient);
    // One line: calendar event title and time, nothing from health records.
    expect(summary.information).toBe(t('modelSettings.consentCalendarData'));
  });

  it('sends nothing when consent is not granted', async () => {
    const http = syntheticApiHttp();
    const authorize = jest.fn(
      async () => 'renewal_required' as 'authorized' | 'renewal_required',
    );

    const outcome = await run(descriptor, http, authorize);

    expect(authorize).toHaveBeenCalled();
    expect(http.requests).toHaveLength(0);
    expect(outcome.status).not.toBe('complete');
  });
});
