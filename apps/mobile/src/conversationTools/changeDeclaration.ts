import { conversationToolDescriptions } from './conversationToolDeclarations';

const text = (description: string) => ({
  type: 'string' as const,
  description,
});

const items = ['memory', 'record', 'recording', 'document', 'health'] as const;

/**
 * One change of a memory or a record, as a model proposes it. A written answer
 * carries a list of these and a voice call sends one with its tool, so both read
 * the same fields. The native attestation generator loads this module too: it
 * imports only the shared descriptions.
 */
export const changeFields = {
  type: 'object' as const,
  properties: {
    action: {
      type: 'string' as const,
      enum: ['save', 'change', 'forget'],
    },
    item: {
      type: 'string' as const,
      enum: items,
      description:
        'record: health records, appointments, meals. recording, document, health (Apple Health): cannot be changed; the app says so.',
    },
    target: text(
      'change, forget: evidenceId of the item, or words only it has. Else "".',
    ),
    from: text(
      'save, change: exact words from a message of the user, now or earlier. Else "".',
    ),
    text: text(
      'save, change: short sentence that stands alone, adds nothing and keeps negation, doubt, dates and amounts. appointment, meal: only the new "YYYY-MM-DD HH:MM" and clinic, or all dishes with commas. Else "".',
    ),
  },
  required: ['action', 'item', 'target', 'from', 'text'],
  additionalProperties: false as const,
};

const name = 'change-memories-and-records';

/** The tool of a call. The model only proposes words; the app keeps them only
 * when it finds them in its own record of what the user said. */
export const changeDeclaration = Object.freeze({
  name,
  description: conversationToolDescriptions[name],
  inputSchema: changeFields,
} as const);

export type ProposedChangeFields = Readonly<{
  action: 'save' | 'change' | 'forget';
  item: (typeof items)[number];
  target: string;
  from: string;
  text: string;
}>;

/** The fields of one proposal, or undefined when an action or an item is
 * unknown. A missing text reads as empty. */
export function readProposedChange(
  value: unknown,
): ProposedChangeFields | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const fields = value as Record<string, unknown>;
  const { action } = fields;
  const item = items.find(kind => kind === fields.item);
  if (
    (action !== 'save' && action !== 'change' && action !== 'forget') ||
    !item
  )
    return;
  const read = (key: string) => {
    const words = fields[key];
    return typeof words === 'string' ? words.trim().slice(0, 1000) : '';
  };
  return {
    action,
    item,
    target: read('target'),
    from: read('from'),
    text: read('text'),
  };
}
