/** Versioned Conversation prompts that share the mixed possibility policy. */
export const conversationPromptVersions = [
  '75',
  '75-prefix',
  '77',
  '78',
  '84',
  '86',
  '88',
  '86p1',
  '88p1',
  '86p1-prefix',
] as const;

/** Version 73 predates the versioned wrapper but shares the policy. */
export const mixedConversationTasks: readonly string[] = [
  '73',
  ...conversationPromptVersions,
];

export type ConversationPromptVersion =
  (typeof conversationPromptVersions)[number];

/** Optional hooks a versioned prompt may add without changing its text. */
export type ConversationPromptHook =
  | 'requiresEvidenceFromStream'
  | 'requiredEvidenceLookupMessages'
  | 'splitConversationTurn';
