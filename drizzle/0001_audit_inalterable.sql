-- Migration manuelle : rend journal_audit inaltérable (ni modification, ni suppression, ni vidage).
CREATE FUNCTION jg_interdire_modification() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'journal_audit est inaltérable';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER journal_audit_pas_de_modification
  BEFORE UPDATE OR DELETE ON journal_audit
  FOR EACH ROW EXECUTE FUNCTION jg_interdire_modification();
--> statement-breakpoint
CREATE TRIGGER journal_audit_pas_de_vidage
  BEFORE TRUNCATE ON journal_audit
  FOR EACH STATEMENT EXECUTE FUNCTION jg_interdire_modification();
