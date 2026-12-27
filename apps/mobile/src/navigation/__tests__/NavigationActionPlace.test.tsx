import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryAction,
  useNavigationPrimaryActionHost,
  type NavigationRouteAction,
} from '../useNavigationPrimaryAction';
import { NavigationActionGroup } from '../navigationActionPlace';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

type State = 'ready' | 'disabled' | 'busy' | 'empty';

const press = jest.fn();
let published: readonly NavigationRouteAction[] = [];
let lastAction: NavigationRouteAction | undefined;
const order = () => published.map(action => action.id);
const find = (id: string) => published.find(action => action.id === id)!;

function Publisher({ id, state = 'ready' }: { id: string; state?: State }) {
  useNavigationRouteActions(
    state === 'empty'
      ? []
      : [
          {
            id,
            label: id,
            accessibilityLabel: id,
            testID: id,
            disabled: state === 'disabled',
            busy: state === 'busy',
            onPress: () => press(id),
          },
        ],
  );
  return null;
}

/** The single-action hook always publishes the id `primary`. */
function PrimaryPublisher({ disabled = false }: { disabled?: boolean }) {
  useNavigationPrimaryAction({
    label: 'Delete',
    accessibilityLabel: 'Delete',
    testID: 'delete',
    disabled,
    onPress: () => press('primary'),
  });
  return null;
}

function Host({
  children,
  routeKey = 'route',
  covered = false,
}: {
  children: ReactNode;
  routeKey?: string;
  covered?: boolean;
}) {
  const { host, actions, action } = useNavigationPrimaryActionHost(routeKey);
  published = actions;
  lastAction = action;
  return (
    <NavigationPrimaryActionContext.Provider value={covered ? null : host}>
      {children}
    </NavigationPrimaryActionContext.Provider>
  );
}

beforeEach(() => press.mockClear());

test.each<State>(['disabled', 'busy', 'empty'])(
  'a publisher that becomes %s and ready again keeps its place',
  async state => {
    const screenWith = (first: State, last: State) => (
      <Host>
        <Publisher id="export" state={first} />
        <Publisher id="delete" state={last} />
      </Host>
    );
    const view = await render(screenWith('ready', 'ready'));
    expect(order()).toEqual(['export', 'delete']);
    await view.rerender(screenWith(state, 'ready'));
    expect(order()).toEqual(
      state === 'empty' ? ['delete'] : ['export', 'delete'],
    );
    await view.rerender(screenWith('ready', 'ready'));
    expect(order()).toEqual(['export', 'delete']);
    expect(lastAction?.id).toBe('delete');
    await view.rerender(screenWith('ready', state));
    await view.rerender(screenWith('ready', 'ready'));
    expect(order()).toEqual(['export', 'delete']);
  },
);

test('a single-action publisher follows the same rule', async () => {
  const screenWith = (disabled: boolean) => (
    <Host>
      <PrimaryPublisher disabled={disabled} />
      <Publisher id="export" />
    </Host>
  );
  const view = await render(screenWith(false));
  await view.rerender(screenWith(true));
  expect(order()).toEqual(['primary', 'export']);
  expect(find('primary').disabled).toBe(true);
  await view.rerender(screenWith(false));
  expect(order()).toEqual(['primary', 'export']);
});

test('a later publisher adds and removes only its own action', async () => {
  const screenWith = (late: boolean, state: State) => (
    <Host>
      {late ? <Publisher id="late" /> : null}
      <Publisher id="export" state={state} />
      <Publisher id="delete" />
    </Host>
  );
  const view = await render(screenWith(false, 'ready'));
  await view.rerender(screenWith(true, 'ready'));
  expect(order()).toEqual(['export', 'delete', 'late']);
  await view.rerender(screenWith(true, 'disabled'));
  expect(order()).toEqual(['export', 'delete', 'late']);
  await view.rerender(screenWith(false, 'disabled'));
  expect(order()).toEqual(['export', 'delete']);
});

test('a group holds its place for publishers that mount late or replace each other', async () => {
  const screenWith = (review: string | null) => (
    <Host>
      <NavigationActionGroup>
        {review ? <Publisher key={review} id={review} /> : null}
      </NavigationActionGroup>
      <Publisher id="export" />
      <Publisher id="delete" />
    </Host>
  );
  const view = await render(screenWith(null));
  expect(order()).toEqual(['export', 'delete']);
  for (const review of ['menu', 'cancel', 'menu']) {
    await view.rerender(screenWith(review));
    expect(order()).toEqual([review, 'export', 'delete']);
  }
});

test('a covered or left route shows nothing and returns in the same order', async () => {
  const screenWith = (
    props: { covered?: boolean; routeKey?: string },
    state: State = 'ready',
  ) => (
    <Host {...props}>
      <Publisher id="export" state={state} />
      <Publisher id="delete" />
    </Host>
  );
  const view = await render(screenWith({}));
  await view.rerender(screenWith({ covered: true }));
  expect(order()).toEqual([]);
  await view.rerender(screenWith({ covered: true }, 'disabled'));
  expect(order()).toEqual([]);
  await view.rerender(screenWith({}));
  expect(order()).toEqual(['export', 'delete']);
  await view.rerender(screenWith({ routeKey: 'other' }));
  expect(order()).toEqual([]);
});

test('a press held from before a state change does not run in the kept place', async () => {
  const screenWith = (state: State) => (
    <Host>
      <Publisher id="export" />
      <Publisher id="delete" state={state} />
    </Host>
  );
  const view = await render(screenWith('ready'));
  const held = find('delete').onPress;
  await view.rerender(screenWith('disabled'));
  await view.rerender(screenWith('ready'));
  await act(async () => {
    held();
  });
  expect(press).not.toHaveBeenCalled();
  await act(async () => {
    find('delete').onPress();
  });
  expect(press.mock.calls).toEqual([['delete']]);
});
