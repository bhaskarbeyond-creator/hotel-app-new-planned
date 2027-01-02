/**
 * [V4-E2E-LIVE] Playwright globalSetup: mint live credentials before any worker spawns.
 *
 * Why a globalSetup instead of a CI step that exports variables
 * -------------------------------------------------------------
 * The live-API specs gate their authorization matrices on `E2E_{ADMIN,BUYER,AGENCY,WORKER}_COOKIE` and
 * `..._TOKEN`, and skip when unset. If producing those values is a CI-step responsibility, then a local run,
 * a re-ordered job, or a forgotten `env:` line silently turns the RBAC matrix back into skipped tests that
 * still report success. Doing it here means the credentials are a property of the *config*, and the config is
 * the thing the specs run under.
 *
 * Ordering: Playwright starts each `webServer` entry before `globalSetup` runs, so the API on 4000 is already
 * serving (its `/api/health` block is what unblocks the start) and the login calls below hit a real server.
 * Workers are forked after globalSetup returns, which is why assigning `process.env` here reaches the specs.
 *
 * Strictness: with `E2E_REQUIRE_ROLE_COOKIES=1` (what CI sets) a failed mint is a hard error rather than a
 * quiet fall back to skips.
 */
import { mintRoleCredentials } from '../../scripts/e2e-live-auth-fixture.mts';

export const LIVE_API_HEALTH_URL = 'http://127.0.0.1:4000/api/health';

export default async function liveAuthGlobalSetup(): Promise<void> {
  const databaseUrl = (process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '').trim();
  const apiBase = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000';
  const strict = process.env.E2E_REQUIRE_ROLE_COOKIES === '1';

  if (!databaseUrl) {
    if (strict) {
      throw new Error(
        'E2E_REQUIRE_ROLE_COOKIES=1 but no DATABASE_URL_OWNER/DATABASE_URL is set: the live-API job must run ' +
          'against the migrated PostgreSQL database, otherwise every RBAC matrix skips and the job is hollow.'
      );
    }
    console.log('[live-auth-setup] no database URL — skipping credential minting (RBAC matrices will self-skip)');
    return;
  }

  const { env, results } = await mintRoleCredentials({ apiBase, databaseUrl });
  const rolesMinted = new Set(Object.keys(env).filter((k) => k.endsWith('_COOKIE')));

  for (const [name, value] of Object.entries(env)) {
    process.env[name] = value;
  }

  const failures = results.filter((r) => !r.cookieHeader || !r.bearerToken);
  console.log(
    `[live-auth-setup] seeded tenants + minted sessions for ${rolesMinted.size}/4 roles` +
      (failures.length
        ? ` (failed: ${failures.map((f) => `${f.role}=${f.status}:${f.error ?? 'no-credential'}`).join(', ')})`
        : '')
  );

  if (strict && rolesMinted.size < 4) {
    throw new Error(
      `E2E_REQUIRE_ROLE_COOKIES=1 but only ${rolesMinted.size}/4 role credentials were minted: ` +
        `${failures.map((f) => f.role).join(', ')} could not log in.`
    );
  }
}
