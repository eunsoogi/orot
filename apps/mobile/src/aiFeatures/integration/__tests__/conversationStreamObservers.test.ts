import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { conversationStreamObservers } from '../conversationStreamObservers';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

// Retained request bodies stay suppressed while content-free admitted events reach the UI.
test('retained stream forwards only initial responses, never provisional clinical prose', () => {
  const onTaskStreamEvent = jest.fn();
  const observer = conversationStreamObservers(
    { onTaskStreamEvent },
    true,
    new LocalEvidenceReferenceRegistry(),
    { providerId: 'synthetic', modelId: 'synthetic' },
  );
  const initial = {
    type: 'initial_response' as const,
    callId: 'call',
    text: 'synthetic receipt',
  };
  observer.onTaskStreamEvent?.({ type: 'started' });
  observer.onTaskStreamEvent?.({
    type: 'text_delta',
    text: 'unvalidated synthetic health prose',
  });
  observer.onTaskStreamEvent?.({
    type: 'text_snapshot',
    text: 'unvalidated synthetic health prose',
  });
  observer.onTaskStreamEvent?.(initial);
  expect(onTaskStreamEvent.mock.calls).toEqual([[initial]]);
});

test('retained stream forwards content-free steering availability while withholding partial output', () => {
  const onTaskStreamEvent = jest.fn();
  const observer = conversationStreamObservers(
    { onTaskStreamEvent },
    true,
    new LocalEvidenceReferenceRegistry(),
    { providerId: 'synthetic', modelId: 'synthetic' },
  );
  const availability = {
    type: 'steering_availability' as const,
    mode: 'live' as const,
  };
  observer.onTaskStreamEvent?.(availability);
  observer.onTaskStreamEvent?.({ type: 'steering_applied' });
  observer.onTaskStreamEvent?.({
    type: 'text_delta',
    text: 'withheld synthetic prose',
  });
  expect(onTaskStreamEvent.mock.calls).toEqual([[availability]]);
});

test.each(apiKeyProviders)(
  '$displayName forwards reviewed openings and status without draft or replacement text',
  descriptor => {
    const onTaskStreamEvent = jest.fn();
    const observer = conversationStreamObservers(
      { onTaskStreamEvent },
      false,
      new LocalEvidenceReferenceRegistry(),
      { providerId: descriptor.id, modelId: 'synthetic' },
    );
    const opening = {
      type: 'initial_response',
      callId: 'reviewed-call',
      text: 'Independently reviewed opening',
    } as const;
    observer.onTaskStreamEvent?.({ type: 'started' });
    observer.onTaskStreamEvent?.({ type: 'text_delta', text: 'Draft A' });
    observer.onTaskStreamEvent?.(opening);
    observer.onTaskStreamEvent?.({ type: 'text_snapshot', text: 'Draft B' });
    observer.onTaskStreamEvent?.({ type: 'steering_applied' });
    expect(onTaskStreamEvent.mock.calls).toEqual([
      [{ type: 'started' }],
      [opening],
      [{ type: 'steering_applied' }],
    ]);
  },
);
