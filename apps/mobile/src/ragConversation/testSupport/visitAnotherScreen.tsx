import { cloneElement } from 'react';
import { act, render, screen } from '@testing-library/react-native';
import type { unsentMessageScreen } from './unsentMessageScreen';

/** Another screen, and back: the conversation is closed and opened again, or it
 * stays mounted below. */
export async function visitAnotherScreen(
  sent: {
    readonly f: Pick<
      Awaited<ReturnType<typeof unsentMessageScreen>>,
      'renderScreen'
    >;
    readonly settle: () => Promise<void>;
  },
  conversation: 'closed' | 'covered',
) {
  if (conversation === 'closed') {
    await act(async () => screen.unmount());
    await sent.settle();
    await render(sent.f.renderScreen());
  } else
    for (const shown of [false, true]) {
      await screen.rerender(
        cloneElement(sent.f.renderScreen(), {
          isEntryCurrent: () => shown,
          ownsConversationPresentation: () => shown,
        }),
      );
      await sent.settle();
    }
  await sent.settle();
}
