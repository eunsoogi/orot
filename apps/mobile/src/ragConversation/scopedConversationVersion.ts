/** Decode only pinned Conversation bases; this conveys no authority. */
export function scopedConversationVersion(version: string) {
  const match = /^79:(75|76|84|85|8[6-9](?:p1)?):([01]{6})$/u.exec(version);
  if (!match || match[0] !== version) return;
  return { base: match[1]!, profile: match[2]! };
}
