-- HELYS Enterprise PostgreSQL 16+ Row-Level Security & Immutability Triggers (v2.0-A)

-- 1. Fonction générique PL/pgSQL d'immutabilité (append-only)
CREATE OR REPLACE FUNCTION helys_forbid_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RECORD: table % refuse % (append-only audit trail)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- Triggers d'immutabilité sur les tables fiscales, grand-livre et registres légaux
DROP TRIGGER IF EXISTS trg_ledger_entries_immutable ON ledger_entries;
CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION helys_forbid_mutation();

DROP TRIGGER IF EXISTS trg_night_audit_runs_no_delete ON night_audit_runs;
CREATE TRIGGER trg_night_audit_runs_no_delete
  BEFORE DELETE ON night_audit_runs
  FOR EACH ROW EXECUTE FUNCTION helys_forbid_mutation();

DROP TRIGGER IF EXISTS trg_fiscal_z_seals_immutable ON fiscal_z_seals;
CREATE TRIGGER trg_fiscal_z_seals_immutable
  BEFORE UPDATE OR DELETE ON fiscal_z_seals
  FOR EACH ROW EXECUTE FUNCTION helys_forbid_mutation();

DROP TRIGGER IF EXISTS trg_ar_settlements_immutable ON ar_settlements;
CREATE TRIGGER trg_ar_settlements_immutable
  BEFORE UPDATE OR DELETE ON ar_settlements
  FOR EACH ROW EXECUTE FUNCTION helys_forbid_mutation();

DROP TRIGGER IF EXISTS trg_guest_complaints_no_delete ON guest_complaints;
CREATE TRIGGER trg_guest_complaints_no_delete
  BEFORE DELETE ON guest_complaints
  FOR EACH ROW EXECUTE FUNCTION helys_forbid_mutation();

-- 2. Isolation stricte Row-Level Security (RLS) par property_id
ALTER TABLE room_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE direct_booking_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE night_audit_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE fiscal_z_seals ENABLE ROW LEVEL SECURITY;
ALTER TABLE ar_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_conflicts ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'room_types',
    'rooms',
    'channel_quotas',
    'direct_booking_holds',
    'ledger_entries',
    'night_audit_runs',
    'fiscal_z_seals',
    'ar_settlements',
    'guest_complaints',
    'sync_outbox_events',
    'sync_conflicts'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_property_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY rls_property_isolation ON %I USING (property_id = NULLIF(current_setting(''app.current_property_id'', true), '''')::BIGINT)',
      tbl
    );
  END LOOP;
END $$;

-- 3. Isolation RLS par organization_id sur legal_entities et intercompany_transfers
ALTER TABLE legal_entities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_org_isolation ON legal_entities;
CREATE POLICY rls_org_isolation ON legal_entities
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::BIGINT);

ALTER TABLE intercompany_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_org_isolation ON intercompany_transfers;
CREATE POLICY rls_org_isolation ON intercompany_transfers
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::BIGINT);
