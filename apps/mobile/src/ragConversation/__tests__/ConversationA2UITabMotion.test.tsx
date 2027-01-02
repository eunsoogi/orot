import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ConversationA2UITabs } from '../ConversationA2UITabs';

type Tabs = Parameters<typeof ConversationA2UITabs>[0]['tabs'];

const titles = ['준비', '진행', '마무리'];
const tabs = titles.map((title, index) => ({
  title,
  child: { component: 'Text', id: `body-${index}`, text: `${title} 본문` },
})) as unknown as Tabs;
// The third tab wraps below the first, as long titles do in an answer.
const frames = [
  { x: 0, y: 0, width: 80, height: 44 },
  { x: 86, y: 0, width: 90, height: 44 },
  { x: 0, y: 50, width: 120, height: 44 },
];

async function draw(reduceMotion: boolean) {
  await render(
    <NavigationMotionContext.Provider value={reduceMotion}>
      <ConversationA2UITabs
        tabs={tabs}
        renderChild={node => <Text>{(node as { text: string }).text}</Text>}
      />
    </NavigationMotionContext.Provider>,
  );
  for (const [index, title] of titles.entries())
    await fireEvent(screen.getByRole('tab', { name: title }), 'layout', {
      nativeEvent: { layout: frames[index] },
    });
}

const select = (index: number) =>
  fireEvent.press(screen.getByRole('tab', { name: titles[index] }));
const target = () =>
  screen.getByTestId('conversation-a2ui-tab-selection-glass', {
    includeHiddenElements: true,
  }).props.selectionTarget;

test('one capsule follows rapid answer tab changes and shows only the last body', async () => {
  await draw(false);
  expect(target()).toMatchObject({ ...frames[0], animated: false });
  await select(1);
  expect(target()).toMatchObject({
    ...frames[1],
    animated: true,
    origin: frames[0],
  });
  await select(2);
  await select(0);
  expect(target()).toMatchObject({
    ...frames[0],
    animated: true,
    origin: frames[2],
  });
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('준비');
  expect(screen.getByText('준비 본문')).toBeVisible();
  expect(screen.queryByText(/^(진행|마무리) 본문$/)).toBeNull();
});

test('Reduce Motion moves the answer tab capsule without a slide', async () => {
  await draw(true);
  await select(2);
  expect(target()).toMatchObject({ ...frames[2], animated: false });
  expect(target().origin).toBeUndefined();
  expect(screen.getByText('마무리 본문')).toBeVisible();
});
