#pragma once

namespace orot::photo {

// Send review gates local enrollment. The schemas store only consent and opaque custody metadata.
inline constexpr auto sendActivationQuery = R"sql(
      WITH expected AS (SELECT ? AS identity)
      SELECT r.activation_id FROM settings_inference_grants r CROSS JOIN expected e
      WHERE r.slot = 'conversation' AND r.domain = 'model' AND r.state = 'active'
      AND json_array_length(e.identity) = 5
      AND r.activation_id IN (json_extract(e.identity, '$[3]') || '-model',
                              json_extract(e.identity, '$[3]') || '-conversation-model')
      AND json_type(r.grant_json, '$.version') = 'integer' AND json_extract(r.grant_json, '$.version') = 1
      AND json_extract(r.grant_json, '$.catalogVersion') = 'model-settings-v1'
      AND json_extract(r.grant_json, '$.identity.providerId') = json_extract(e.identity, '$[0]')
      AND json_extract(r.grant_json, '$.identity.modelId') = json_extract(e.identity, '$[1]')
      AND json_extract(r.grant_json, '$.identity.recipient') = json_extract(e.identity, '$[2]')
      AND json_extract(r.grant_json, '$.identity.authorityGeneration') = json_extract(e.identity, '$[3]')
      AND json_extract(r.grant_json, '$.identity.credentialEpoch') = json_extract(e.identity, '$[4]')
      AND (SELECT COUNT(*) FROM json_each(r.grant_json, '$.permissions') p
           WHERE json_extract(p.value, '$.purpose') = 'conversation_direct_photo') = 1
      AND EXISTS (SELECT 1 FROM json_each(r.grant_json, '$.permissions') p
           WHERE json_extract(p.value, '$.purpose') = 'conversation_direct_photo'
           AND json_extract(p.value, '$.policyVersion') = 'selected-inline-photo-group-with-local-caption-v4'
           AND json_type(p.value, '$.sourceKinds') = 'array' AND json_array_length(p.value, '$.sourceKinds') = 0
           AND json_type(p.value, '$.dataCategories') = 'array'
           AND json_array_length(p.value, '$.dataCategories') = 2
           AND EXISTS (SELECT 1 FROM json_each(p.value, '$.dataCategories') WHERE value = 'selected_photo_image')
           AND EXISTS (SELECT 1 FROM json_each(p.value, '$.dataCategories') WHERE value = 'selected_photo_question'))
    )sql";

inline constexpr auto enrollmentSchema = R"sql(
    CREATE TABLE IF NOT EXISTS conversation_photo_local_enrollment (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        selection_key TEXT NOT NULL, send_activation TEXT NOT NULL, device_generation TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS conversation_photo_local_enrollment_replaced
    AFTER UPDATE OF device_generation ON conversation_photo_local_enrollment
    WHEN OLD.device_generation != NEW.device_generation BEGIN
        UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE enrollment = OLD.device_generation;
    END;
    CREATE TRIGGER IF NOT EXISTS conversation_photo_local_enrollment_revoked
    AFTER DELETE ON conversation_photo_local_enrollment BEGIN
        UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE enrollment = OLD.device_generation;
    END;
)sql";

inline constexpr auto groupSchema = R"sql(
          CREATE TABLE IF NOT EXISTS conversation_sent_photo_groups (
            reply TEXT PRIMARY KEY NOT NULL, session TEXT NOT NULL,
            version INTEGER NOT NULL, generation INTEGER NOT NULL,
            enrollment TEXT NOT NULL, writer TEXT NOT NULL, expires INTEGER NOT NULL,
            member_count INTEGER NOT NULL CHECK (member_count BETWEEN 1 AND 3),
            state TEXT NOT NULL CHECK (state IN ('reserved','claimed','committed','retired'))
          );
          CREATE TABLE IF NOT EXISTS conversation_sent_photo_group_members (
            reply TEXT NOT NULL, position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2),
            file TEXT NOT NULL UNIQUE, cleaned INTEGER NOT NULL DEFAULT 0 CHECK (cleaned IN (0, 1)),
            PRIMARY KEY (reply, position)
          );
          CREATE TRIGGER IF NOT EXISTS conversation_sent_photo_group_reply_deleted
          AFTER DELETE ON conversation_direct_photo_replies BEGIN
            UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE reply = OLD.id;
          END;
          CREATE TRIGGER IF NOT EXISTS conversation_sent_photo_group_parent_invalidated
          AFTER INSERT ON conversation_invalid_parents BEGIN
            UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE reply = NEW.id;
          END;
        )sql";

inline constexpr auto retirePendingGroupQuery = R"sql(
          UPDATE conversation_sent_photo_groups SET state = 'retired'
          WHERE reply = (SELECT reply FROM conversation_sent_photo_groups
            WHERE (state IN ('reserved','claimed') AND expires <= ?)
              OR (state <> 'retired' AND enrollment = ?) ORDER BY expires, reply LIMIT 1)
        )sql";

inline constexpr auto nextCleanupFileQuery = R"sql(
          SELECT m.file FROM conversation_sent_photo_group_members m
          JOIN conversation_sent_photo_groups g ON g.reply = m.reply
          WHERE g.state = 'retired' AND m.cleaned = 0 ORDER BY m.file LIMIT 1
        )sql";

inline constexpr auto confirmCleanupFileQuery = R"sql(
          SELECT m.file FROM conversation_sent_photo_group_members m
          JOIN conversation_sent_photo_groups g ON g.reply = m.reply
          WHERE g.state = 'retired' AND m.cleaned = 0 AND m.file = ?
        )sql";

} // namespace orot::photo
