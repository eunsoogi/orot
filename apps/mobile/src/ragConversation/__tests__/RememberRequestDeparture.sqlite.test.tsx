import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import { act, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { pressAlertButton } from '../../../test-support/pressAlertButton';
import { t } from '../../i18n';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { conversationInApp } from '../testSupport/conversationInApp';
import { departingApp } from '../testSupport/departingApp';
import { settle } from '../testSupport/leaveWhileRemembering';
import { submitPossibilityFixture as submit } from '../testSupport/semanticPossibilityBookmarkFixture';

const statement = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
const words = `${statement} 이 내용을 기억해 줘.`;

describe.each(['apple-foundation-models', 'anthropic-api'])(
  '%s',
  providerId => {
    test.each(['another conversation', 'the app switcher'] as const)(
      'answers once after leaving for %s before the confirmation',
      async departure => {
        let app!: ReturnType<typeof departingApp>;
        const answer = Promise.withResolvers<void>();
        const model = jest.fn(() => answer.promise);
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const f = await conversationInApp(providerId, {
          automatic: false,
          model: { statement, onAsk: model },
          execution(display) {
            app = departingApp(display.move);
            jest
              .mocked(conversationExecutionNative)
              .mockReturnValue(app.execution);
            return app.execution;
          },
        });
        try {
          await f.ready();
          const first = f.session().id;
          await submit(words);
          await waitFor(() => expect(model).toHaveBeenCalledTimes(1));
          await act(async () => {
            if (departure === 'the app switcher') app.leave('inactive');
            else {
              await f.storage.createSession(
                'other',
                await f.storage.currentGeneration(),
              );
              await f
                .conversations()
                .attachExisting('other', 0, '2026-11-18T00:00:00.000Z');
            }
            answer.resolve();
          });
          await settle();
          expect(alert).not.toHaveBeenCalled();
          await act(async () => {
            if (departure === 'the app switcher') app.comeBack();
            else f.conversations().select(first);
          });
          await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
          await pressAlertButton(alert, 1);
          await waitFor(() => {
            expect(
              f.session().messages.map(({ role, content }) => [role, content]),
            ).toEqual([
              ['user', words],
              ['assistant', t('historyDisplay.savedConversationMemory')],
            ]);
          });
          expect(model).toHaveBeenCalledTimes(1);
        } finally {
          answer.resolve();
          alert.mockRestore();
          await f.close();
        }
      },
    );

    test.each(
      (['app', 'conversation'] as const).flatMap(way =>
        ([1, 2] as const).flatMap(checkIndex =>
          (['before', 'after'] as const).map(when => ({
            way,
            checkIndex,
            when,
          })),
        ),
      ),
    )(
      'resumes once when protected-data check $checkIndex delays across $way return ($when)',
      async ({ way, checkIndex, when }) => {
        let app!: ReturnType<typeof departingApp>;
        const gate = Promise.withResolvers<void>();
        const model = jest.fn(async () => {});
        let armed = false;
        let checks = 0;
        let held = false;
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const f = await conversationInApp(providerId, {
          automatic: false,
          model: { statement, onAsk: model },
          execution(display) {
            app = departingApp(display.move);
            const read = app.execution.protectedDataAvailable;
            app.execution.protectedDataAvailable = async () => {
              const stack = String(new Error('synthetic check').stack ?? '');
              if (
                armed &&
                !held &&
                stack.includes('conversationTemplateOwner')
              ) {
                checks += 1;
                if (checks === checkIndex) {
                  held = true;
                  await gate.promise;
                }
              }
              return read();
            };
            jest
              .mocked(conversationExecutionNative)
              .mockReturnValue(app.execution);
            return app.execution;
          },
        });
        try {
          await f.ready();
          const first = f.session().id;
          let other: number | undefined;
          const leave = async () => {
            if (way === 'app') app.leave('inactive');
            else if (other !== undefined) f.conversations().select(other);
            else {
              await f.storage.createSession(
                'other',
                await f.storage.currentGeneration(),
              );
              await f
                .conversations()
                .attachExisting('other', 0, '2026-11-18T00:00:00.000Z');
              other = f.conversations().getSnapshot().activeId;
            }
          };
          const back = () =>
            way === 'app' ? app.comeBack() : f.conversations().select(first);
          armed = true;
          await submit(words);
          await waitFor(() => expect(held).toBe(true));
          expect(model).toHaveBeenCalledTimes(1);
          await act(async () => {
            await leave();
          });
          if (when === 'before')
            await act(async () => {
              back();
            });
          await act(async () => {
            gate.resolve();
          });
          await settle();
          if (when === 'after')
            await act(async () => {
              back();
            });
          await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
          await pressAlertButton(alert, 1);
          await waitFor(() => {
            expect(
              f.session().messages.map(({ role, content }) => [role, content]),
            ).toEqual([
              ['user', words],
              ['assistant', t('historyDisplay.savedConversationMemory')],
            ]);
          });
          expect(model).toHaveBeenCalledTimes(1);
        } finally {
          gate.resolve();
          alert.mockRestore();
          await f.close();
        }
      },
    );

    test('never resumes confirmation when locked during the delayed check', async () => {
      let app!: ReturnType<typeof departingApp>;
      const gate = Promise.withResolvers<void>();
      const model = jest.fn(async () => {});
      let armed = false;
      let held = false;
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const f = await conversationInApp(providerId, {
        automatic: false,
        model: { statement, onAsk: model },
        execution(display) {
          app = departingApp(display.move);
          const read = app.execution.protectedDataAvailable;
          app.execution.protectedDataAvailable = async () => {
            const stack = String(new Error('synthetic check').stack ?? '');
            if (armed && !held && stack.includes('conversationTemplateOwner')) {
              held = true;
              await gate.promise;
            }
            return read();
          };
          jest
            .mocked(conversationExecutionNative)
            .mockReturnValue(app.execution);
          return app.execution;
        },
      });
      try {
        await f.ready();
        armed = true;
        await submit(words);
        await waitFor(() => expect(held).toBe(true));
        await act(async () => {
          app.lock();
          gate.resolve();
        });
        await settle();
        await act(async () => {
          app.comeBack();
        });
        await settle();
        expect(alert).not.toHaveBeenCalled();
        expect(await f.savedNotes()).toHaveLength(0);
        expect(
          f
            .session()
            .messages.some(
              m =>
                m.role === 'assistant' &&
                m.content === t('historyDisplay.savedConversationMemory'),
            ),
        ).toBe(false);
        expect(f.session().busy).toBe(false);
        expect(model).toHaveBeenCalledTimes(1);
      } finally {
        gate.resolve();
        alert.mockRestore();
        await f.close();
      }
    });
  },
);
