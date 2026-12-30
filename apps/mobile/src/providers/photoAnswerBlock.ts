/** A photo reply can contain one JSON block on its own lines or in one
 * closed code fence. Structural markers outside the block could be a second
 * or partial answer, so reject ambiguity before callers interpret its values.
 * Surrounding prose is for feature-specific ambiguity checks only, never evidence.
 */
export function singlePhotoAnswerBlock(reply: string) {
  const found =
    /^[ \t]*(?:```[ \t]*[a-z]*\s*([[{"][\s\S]*[\]}"])\s*```|([[{"][\s\S]*[\]}"]))[ \t]*$/imu.exec(
      reply,
    );
  if (!found) return null;
  const surrounding =
    reply.slice(0, found.index) + reply.slice(found.index + found[0].length);
  if (/[[\]{}`]/u.test(surrounding)) return null;
  const json = found[1] ?? found[2];
  return json === undefined ? null : { json, surrounding };
}
