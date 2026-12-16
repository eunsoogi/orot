import { anthropicMessagesWire } from '../anthropicMessagesWire';
import { anthropicRequestBody } from '../anthropicRequestBody';
import { syntheticAnthropicKey } from '../testSupport/syntheticApiHttp';
import {
  continued,
  exhausted,
  first,
  second,
} from '../testSupport/orderedConversationRequests';

// Claude prompt caching is off in production. Marker placement is exercised
// only through an explicitly authorized synthetic serialization.
describe('Claude cache markers', () => {
  const markers = (body: unknown) =>
    JSON.stringify(body).split('"cache_control"').length - 1;

  it('sends no marker on the production wire', () => {
    for (const request of [first, continued, exhausted, second]) {
      expect(markers(anthropicRequestBody('claude-synthetic', request))).toBe(
        0,
      );
      for (const body of [
        anthropicMessagesWire.generateRequest(
          syntheticAnthropicKey,
          'claude-synthetic',
          request,
        ).body,
        anthropicMessagesWire.stream!.request(
          syntheticAnthropicKey,
          'claude-synthetic',
          request,
        ).body,
      ])
        expect(body).not.toContain('cache_control');
    }
  });

  it('places stable and history-end markers only in a synthetic authorized serialization', () => {
    const withHistory = anthropicRequestBody(
      'claude-synthetic',
      second,
      'authorized',
    );
    expect(markers(withHistory)).toBe(2);
    expect(withHistory.system).toEqual([
      {
        type: 'text',
        text: 'Synthetic shared policy.\n\nSynthetic tool policy.',
        cache_control: { type: 'ephemeral' },
      },
    ]);
    const [opening] = withHistory.messages;
    expect(opening.content[0]).toEqual({
      type: 'text',
      text: 'Synthetic history block.',
      cache_control: { type: 'ephemeral' },
    });
    // The default five-minute lifetime: no explicit TTL, no current-turn marker.
    expect(JSON.stringify(withHistory)).not.toContain('ttl');
    expect(
      opening.content
        .slice(1)
        .some((block: object) => 'cache_control' in block),
    ).toBe(false);
    expect(
      markers(anthropicRequestBody('claude-synthetic', first, 'authorized')),
    ).toBe(1);
  });

  it.each([
    ['no tools', { ...second, tools: undefined }],
    ['no ordered boundary', { ...second, conversationPrefix: undefined }],
  ])('sends no marker with %s', (_case, request) => {
    expect(
      markers(anthropicRequestBody('claude-synthetic', request, 'authorized')),
    ).toBe(0);
  });
});
