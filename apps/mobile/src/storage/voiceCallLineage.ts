/** SQL over what the results that a voice call received were built on. The
 * saved transcript itself never changes; these rows only say which lines of it
 * a model may read. */

/** A result delivered to a call, as a node in the line of `closedToModelUse`. */
export const voiceDeliveryNode = 'voice-delivery:';
const partGlob = 'voice-end:live-*#*';

/** The call-end marker that owns a part id. Null for a typed turn. */
export const voiceCallMarkerSql = (id: string) =>
  `CASE WHEN ${id} GLOB '${partGlob}' THEN substr(${id}, 1, instr(${id}, '#') - 1) END`;

/** SQL condition: the id is a part of a call. */
export const voiceCallPartSql = (id: string) => `${id} GLOB '${partGlob}'`;

/** The number after `sign` in a part id: `#2@7` is part 2, cut at line 7. */
const numberAfter = (id: string, sign: '#' | '@') =>
  `CAST(substr(${id}, instr(${id}, '${sign}') + 1) AS INTEGER)`;

/** The links that run through a call. A part was built on each delivery whose
 * first line it can hold: not on a delivery that begins in a later part, nor
 * on one that begins at or after the line where the part was cut. The person's
 * own words of a call without a recorded origin (`#2@user`) have none. */
export const voiceCallLinks = (linked: string, kinds: string) => [
  {
    to: 'd.id',
    from: `line l CROSS JOIN conversation_voice_deliveries d
        ON d.marker_id = ${voiceCallMarkerSql('l.id')} AND d.from_part <= ${numberAfter('l.id', '#')}
        AND (instr(l.id, '@') = 0 OR d.from_order < ${numberAfter('l.id', '@')})`,
  },
  {
    to: linked,
    from: `line l CROSS JOIN conversation_voice_delivery_sources e
        ON l.id GLOB '${voiceDeliveryNode}*' AND e.artifact_id = l.id AND e.record_kind IN ${kinds}`,
  },
];

/** SQL condition: the call of this part is gone, or its conversation is hidden
 * or removed. It has no row among the answers, so it is looked up here. */
export const barredVoiceCall = (id: string) =>
  `${voiceCallMarkerSql(id)} NOT IN (SELECT vm.id FROM conversation_voice_end_markers vm
        JOIN conversation_artifact_sessions vs ON vs.id = vm.session_id AND vs.hidden = 0
        WHERE NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id = vs.id))`;

/** The deliveries to the saved calls of one conversation. */
export const SESSION_VOICE_DELIVERIES_SQL = `SELECT d.id FROM conversation_voice_end_markers m
  JOIN conversation_voice_deliveries d ON d.marker_id = m.id WHERE m.session_id = ?`;

const recorded = (id: string) =>
  `${id} IN (SELECT marker_id FROM conversation_voice_call_origins)`;
/** The first line that no model reads any more. Reads the CTE `closed`. */
const cut = `(SELECT min(d.from_order) FROM conversation_voice_deliveries d
    WHERE d.marker_id = m.id AND d.from_part IS NOT NULL AND d.id IN (SELECT id FROM closed))`;

/** For the marker `m` and its captions `c`: how much of the call is read. */
export const VOICE_CALL_READING_SQL = `${recorded('m.id')} AS recorded, ${cut} AS cut`;

/** SQL condition on `m` and `c`: a line of the call is left out. The stored
 * text escapes the quotes of spoken words, so they cannot match the role. */
export const VOICE_CALL_LEFT_OUT_SQL = `CASE WHEN ${recorded('m.id')} THEN ${cut} IS NOT NULL
    ELSE instr(c.caption_json, '"role":"assistant"') > 0 END`;

/** SQL condition: the part id is of the kind that is read for this call. An id
 * from before this rule names the whole part, which also held the answers. */
export const voiceCallPartReadable = (id: string, marker: string) =>
  `(${id} GLOB '*@user') <> (${recorded(marker)})`;
