import {
  unifiedConsent,
  type ConsentPart,
  type ModelSettingsSection,
} from '../unifiedConsent';

const part = (
  section: ModelSettingsSection,
  missing: boolean,
  grant: ConsentPart['grant'] = async () => undefined,
): ConsentPart => ({
  section,
  missing,
  grant,
  summary: {
    providerId: section,
    modelId: 'synthetic',
    recipient: section,
    subtitle: '',
    paragraphs: [{ kind: 'health', text: section }],
    notice: '',
  } as unknown as ConsentPart['summary'],
});
const named = (parts: readonly ConsentPart[], selected: boolean) =>
  unifiedConsent(parts, selected).summary?.models?.map(
    ({ recipient }) => recipient,
  );

test('what is new comes first, then the order of the sections', () => {
  const parts = [
    part('menu', true),
    part('voice', false),
    part('conversation', false),
    part('calendar', true),
  ];
  // Without the overseas choice the stored consents do not count either.
  expect(named(parts, false)).toEqual([
    'calendar',
    'menu',
    'conversation',
    'voice',
  ]);
  expect(named(parts, true)).toEqual(['calendar', 'menu']);
});

test('one part that cannot be stored stops none of the others, and is reported', async () => {
  const stored: string[] = [];
  const keep = (name: string) => async () => {
    stored.push(name);
  };
  const consent = unifiedConsent(
    [
      part('voice', true, keep('voice')),
      part('day', true, async () => {
        throw new Error('Synthetic full disk');
      }),
      part('conversation', true, keep('conversation')),
      part('calendar', false, keep('calendar')),
    ],
    true,
  );
  await expect(consent.grant(() => true)).rejects.toThrow();
  expect(stored).toEqual(['conversation', 'voice']);
});
