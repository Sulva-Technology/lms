-- Loaded before each policy test. act_as() switches to the authenticated API
-- role with a given user's JWT subject, so RLS applies exactly as it would to
-- a PostgREST request from that person. act_as(NULL) returns to the owner.
CREATE OR REPLACE FUNCTION pg_temp.act_as(uid UUID) RETURNS VOID AS $$
BEGIN
  IF uid IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', false);
    PERFORM set_config('request.jwt.claim.role', '', false);
    EXECUTE 'RESET ROLE';
  ELSE
    PERFORM set_config('request.jwt.claim.sub', uid::text, false);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', false);
    EXECUTE 'SET ROLE authenticated';
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION pg_temp.expect(ok BOOLEAN, message TEXT) RETURNS VOID AS $$
BEGIN
  IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'policy check failed: %', message; END IF;
END;
$$ LANGUAGE plpgsql;
