-- P0 hardening (idempotent) : immutabilite caisse/folios, verrou date metier, audit bareme timbre.
-- Applique a chaque bootstrap apres migrations et seed.

-- 1. Une session de caisse fermee (CLOSED / AUTO_CLOSED) est scellee : ni UPDATE ni DELETE.
CREATE TRIGGER IF NOT EXISTS trg_cashier_sessions_sealed_update
BEFORE UPDATE ON cashier_sessions
WHEN OLD.status <> 'OPEN'
BEGIN
    SELECT RAISE(ABORT, 'CASHIER_SHIFT_SEALED: session de caisse cloturee, modification interdite.');
END;

CREATE TRIGGER IF NOT EXISTS trg_cashier_sessions_sealed_delete
BEFORE DELETE ON cashier_sessions
WHEN OLD.status <> 'OPEN'
BEGIN
    SELECT RAISE(ABORT, 'CASHIER_SHIFT_SEALED: session de caisse cloturee, suppression interdite.');
END;

-- 2. Interdit la suppression d'un folio (et donc la cascade sur folio_windows).
CREATE TRIGGER IF NOT EXISTS trg_folios_no_delete
BEFORE DELETE ON folios
BEGIN
    SELECT RAISE(ABORT, 'FOLIO_DELETE_FORBIDDEN: suppression des folios interdite (protection folio_windows en cascade).');
END;

-- 3. La date metier ne peut avancer que de +1 jour apres un Night Audit scelle COMPLETED
--    portant sur la date sortante. Toute modification directe est rejetee.
CREATE TRIGGER IF NOT EXISTS trg_hotel_state_business_date_guard
BEFORE UPDATE OF current_business_date ON hotel_state
WHEN NEW.current_business_date IS NOT OLD.current_business_date
 AND NOT (
     NEW.current_business_date = date(OLD.current_business_date, '+1 day')
     AND EXISTS (
         SELECT 1 FROM night_audit_runs
         WHERE business_date = OLD.current_business_date
           AND status = 'COMPLETED'
     )
 )
BEGIN
    SELECT RAISE(ABORT, 'BUSINESS_DATE_LOCKED: modification de current_business_date hors Night Audit scelle interdite.');
END;

CREATE TRIGGER IF NOT EXISTS trg_properties_business_date_guard
BEFORE UPDATE OF current_business_date ON properties
WHEN NEW.current_business_date IS NOT OLD.current_business_date
 AND (SELECT COUNT(*) FROM users) > 0
 AND NOT (
     NEW.current_business_date = date(OLD.current_business_date, '+1 day')
     AND EXISTS (
         SELECT 1 FROM night_audit_runs
         WHERE business_date = OLD.current_business_date
           AND status = 'COMPLETED'
           AND (property_id IS NULL OR property_id = OLD.id)
     )
 )
BEGIN
    SELECT RAISE(ABORT, 'BUSINESS_DATE_LOCKED: modification de current_business_date hors Night Audit scelle interdite.');
END;

-- 4. Traçabilite de toute modification du bareme de droit de timbre dans audit_logs.
--    L'utilisateur rattache est le premier compte existant (contexte technique trigger, pas session HTTP).
CREATE TRIGGER IF NOT EXISTS trg_stamp_duty_brackets_audit_insert
AFTER INSERT ON stamp_duty_brackets
WHEN (SELECT COUNT(*) FROM users) > 0
BEGIN
    INSERT INTO audit_logs (property_id, entity_type, entity_id, action, user_id, payload)
    VALUES (
        1,
        'stamp_duty_brackets',
        NEW.id,
        'STAMP_DUTY_BRACKET_INSERT',
        (SELECT id FROM users ORDER BY id LIMIT 1),
        json_object(
            'event', 'INSERT',
            'id', NEW.id,
            'effective_from', NEW.effective_from,
            'min_amount_minor', NEW.min_amount_minor,
            'max_amount_minor', NEW.max_amount_minor,
            'rate_bps', NEW.rate_bps,
            'min_duty_minor', NEW.min_duty_minor,
            'max_duty_minor', NEW.max_duty_minor,
            'is_active', NEW.is_active
        )
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_stamp_duty_brackets_audit_update
AFTER UPDATE ON stamp_duty_brackets
WHEN (SELECT COUNT(*) FROM users) > 0
BEGIN
    INSERT INTO audit_logs (property_id, entity_type, entity_id, action, user_id, payload)
    VALUES (
        1,
        'stamp_duty_brackets',
        NEW.id,
        'STAMP_DUTY_BRACKET_UPDATE',
        (SELECT id FROM users ORDER BY id LIMIT 1),
        json_object(
            'event', 'UPDATE',
            'id', NEW.id,
            'old_rate_bps', OLD.rate_bps,
            'new_rate_bps', NEW.rate_bps,
            'old_min_amount_minor', OLD.min_amount_minor,
            'new_min_amount_minor', NEW.min_amount_minor,
            'old_max_amount_minor', OLD.max_amount_minor,
            'new_max_amount_minor', NEW.max_amount_minor,
            'old_min_duty_minor', OLD.min_duty_minor,
            'new_min_duty_minor', NEW.min_duty_minor,
            'old_max_duty_minor', OLD.max_duty_minor,
            'new_max_duty_minor', NEW.max_duty_minor,
            'old_is_active', OLD.is_active,
            'new_is_active', NEW.is_active
        )
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_stamp_duty_brackets_audit_delete
AFTER DELETE ON stamp_duty_brackets
WHEN (SELECT COUNT(*) FROM users) > 0
BEGIN
    INSERT INTO audit_logs (property_id, entity_type, entity_id, action, user_id, payload)
    VALUES (
        1,
        'stamp_duty_brackets',
        OLD.id,
        'STAMP_DUTY_BRACKET_DELETE',
        (SELECT id FROM users ORDER BY id LIMIT 1),
        json_object(
            'event', 'DELETE',
            'id', OLD.id,
            'effective_from', OLD.effective_from,
            'min_amount_minor', OLD.min_amount_minor,
            'max_amount_minor', OLD.max_amount_minor,
            'rate_bps', OLD.rate_bps,
            'min_duty_minor', OLD.min_duty_minor,
            'max_duty_minor', OLD.max_duty_minor,
            'is_active', OLD.is_active
        )
    );
END;
