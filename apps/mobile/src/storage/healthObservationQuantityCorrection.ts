/** Permit changes to quantity amount and unit while preserving record identity,
 * time, measurement kind, provenance and every other payload field. */
export const healthObservationQuantityCorrection = `OLD.id IS NEW.id AND OLD.effective_at IS NEW.effective_at AND
      COALESCE(CASE WHEN json_valid(OLD.payload_json) AND json_valid(NEW.payload_json) THEN
        json_extract(OLD.payload_json, '$.value.kind') = 'quantity'
        AND json_type(OLD.payload_json, '$.value.amount') IN ('integer', 'real')
        AND json_type(NEW.payload_json, '$.value.amount') IN ('integer', 'real')
        AND json_type(OLD.payload_json, '$.value.unit') = 'text'
        AND json_type(NEW.payload_json, '$.value.unit') = 'text'
        AND trim(json_extract(OLD.payload_json, '$.value.unit')) <> ''
        AND trim(json_extract(NEW.payload_json, '$.value.unit')) <> ''
        AND (
          json_extract(OLD.payload_json, '$.value.amount') IS NOT json_extract(NEW.payload_json, '$.value.amount')
          OR json_extract(OLD.payload_json, '$.value.unit') IS NOT json_extract(NEW.payload_json, '$.value.unit')
        )
        AND json_remove(OLD.payload_json, '$.value.amount', '$.value.unit') IS
          json_remove(NEW.payload_json, '$.value.amount', '$.value.unit')
      ELSE 0 END, 0)`;
