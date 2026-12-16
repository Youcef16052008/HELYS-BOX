PRAGMA foreign_keys = ON;

-- 1. Stockage idempotence API (Idempotency-Key par établissement et route)
CREATE TABLE IF NOT EXISTS api_idempotency_keys (
    property_id     INTEGER NOT NULL DEFAULT 1 REFERENCES properties(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    route_key       TEXT NOT NULL,
    actor_user_id   INTEGER NOT NULL REFERENCES users(id),
    status_code     INTEGER NOT NULL,
    response_json   TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (property_id, idempotency_key, route_key)
);

-- 2. Index unique partiel anti-double-booking Spec v1.1 (property_id, room_id, stay_date)
CREATE UNIQUE INDEX IF NOT EXISTS uq_no_room_double_booking
ON reservation_nights(property_id, room_id, stay_date)
WHERE room_id IS NOT NULL AND status IN ('RESERVED', 'IN_HOUSE');

-- 3. Index unique partiel : un seul shift ouvert par opérateur et établissement
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_open_shift_per_staff
ON cashier_sessions(property_id, user_id)
WHERE status = 'OPEN';
