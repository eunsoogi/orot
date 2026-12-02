import { createConversationSessions } from '../conversationSessions';
import { conversationA2UICatalog } from '../conversationA2UI';
import { acceptConversationA2UIFrameSequence } from '../conversationA2UIFrameSequence';
import { createElement } from 'react';
import { render, screen } from '@testing-library/react-native';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';

test('a validated late layout cannot enter the replacement reply after cancellation', async () => {
  const answer = 'Synthetic first line\n\nSynthetic second line';
  const frame = JSON.stringify({
    version: '1.0',
    createSurface: {
      surfaceId: 'orot:response:draft',
      catalogId: conversationA2UICatalog,
      components: [
        { id: 'root', component: 'Column', children: ['first', 'second'] },
        { id: 'first', component: 'Text', text: 'Synthetic first line' },
        { id: 'second', component: 'Text', text: 'Synthetic second line' },
      ],
    },
  });
  const layout = acceptConversationA2UIFrameSequence([frame], answer, true);
  expect(layout).toMatchObject({
    component: 'Column',
    children: [
      { text: 'Synthetic first line' },
      { text: 'Synthetic second line' },
    ],
  });
  if (!layout) throw new Error('Expected validated layout');
  const control = createConversationSessions();
  try {
    // The same validated layout must render when its request completes normally.
    control.setDraft(1, 'Synthetic control request');
    await control.send(1, async () => ({
      status: 'answer',
      answer,
      citations: [],
      a2uiPresentation: layout,
    }));
    const messages = control.getSnapshot().sessions[0]!.messages;
    expect(messages.at(-1)?.a2uiPresentation).toBe(layout);
    const view = await render(
      createElement(ConversationTranscriptMessages, {
        messages,
        instructions: undefined,
        replyFocus: undefined,
        onLayout: jest.fn(),
        messageProps: { onOpenSource: jest.fn(), onLinkError: jest.fn() },
      }),
    );
    expect(screen.getByText('Synthetic first line')).toBeTruthy();
    expect(screen.getByText('Synthetic second line')).toBeTruthy();
    await view.unmount();
  } finally {
    control.dispose();
  }
  const sessions = createConversationSessions();
  let release!: () => void;
  let ready!: () => void;
  const started = new Promise<void>(resolve => {
    ready = resolve;
  });
  try {
    sessions.setDraft(1, 'Synthetic first request');
    const first = sessions.send(1, async () => {
      ready();
      await new Promise<void>(resolve => {
        release = resolve;
      });
      return {
        status: 'answer',
        answer,
        citations: [],
        a2uiPresentation: layout,
      };
    });
    await started;
    // Retire the first owner before publishing its already validated result.
    sessions.cancel(1);
    sessions.setDraft(1, 'Synthetic replacement request');
    await sessions.send(1, async () => ({
      status: 'answer',
      answer: 'Synthetic replacement',
      citations: [],
    }));
    release();
    await first;
    const messages = sessions.getSnapshot().sessions[0]!.messages;
    expect(messages.filter(message => message.a2uiPresentation)).toEqual([]);
    expect(
      messages
        .filter(message => message.role === 'assistant')
        .map(message => message.content),
    ).toEqual(['', 'Synthetic replacement']);
  } finally {
    sessions.dispose();
  }
});
