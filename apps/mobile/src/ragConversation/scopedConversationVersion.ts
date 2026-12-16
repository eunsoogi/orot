/** Decode only pinned Conversation bases; this conveys no authority. */
export function scopedConversationVersion(version: string) {
  const match =
    /^79:(75|76|8[45](?:-ordered)?|8[67](?:p1)?|8[89](?:p1|-ordered(?:-p1)?)?):([01]{6})$/u.exec(
      version,
    );
  if (!match || match[0] !== version) return;
  return { base: match[1]!, profile: match[2]! };
}
