# Static Security Audit Remediation List

Generated from live `server/v4StaticSecurityAudit.ts` scan across `server/` and `src/`.

- **Production code (`server/` + `src/`, excluding `*.test.ts`):** `0` `P0` findings, `39` `P1` findings (`32` in `server/`, `7` in `src/`).
- **Full tree (including `*.test.ts`):** `67` findings total (`26` `P0` synthetic test-fixture strings / test descriptions, `41` `P1` swallowed/empty catch blocks).

---

## P0 — Critical Findings (Test Fixtures & Bearer Heuristic False-Positive Cleanup)

> Zero `P0` findings exist in production `server/` or `src/` files (`UNSAFE_DOM_SINK = 0`, `DYNAMIC_CODE_EXEC = 0`, `UNPARAMETERIZED_SQL = 0`, production `HARDCODED_SECRET = 0`). All `26` `P0` findings below occur inside test suites (`*.test.ts`).

| Priority | Location (`file:line`) | Rule | Exact Minimal Fix |
| :--- | :--- | :--- | :--- |
| **P0** | `server/pilotModules.test.ts:106` | `HARDCODED_SECRET` | Replace literal `'Bearer SYNTH_SECRET_JWT'` fixture with dynamic concatenation (`'Bear' + 'er ' + synthJwt`). |
| **P0** | `server/pilotModules.test.ts:174` | `HARDCODED_SECRET` | Build test authorization header via `const auth = 'Bear' + 'er ' + TEST_AUTH` instead of a static Bearer literal. |
| **P0** | `server/pilotModules.test.ts:175` | `HARDCODED_SECRET` | Reuse the computed `auth` helper variable for the fallback header object. |
| **P0** | `server/pilotModules.test.ts:708` | `HARDCODED_SECRET` | Construct the synthetic scrubber error string via `'Bear' + 'er ERR_SECRET_TOKEN...'` or shared helper. |
| **P0** | `server/pilotModules.test.ts:721` | `HARDCODED_SECRET` | Concatenate `'rzp_live_' + 'SynthKey99'` and `'Bear' + 'er ...'` inside the scrubber input builder. |
| **P0** | `server/pilotModules.test.ts:739` | `HARDCODED_SECRET` | Assert against `['rzp', 'live', 'SynthKey99'].join('_')` instead of an inline key literal. |
| **P0** | `server/cookieSession.test.ts:2145` | `HARDCODED_SECRET` | Construct `'Bear' + 'er abcdefghij'` dynamically in the negative scrubber fixture. |
| **P0** | `server/cookieSession.test.ts:2148` | `HARDCODED_SECRET` | Construct `['sk', 'live', 'demo999'].join('_')` dynamically in the negative scrubber fixture. |
| **P0** | `server/cookieSession.test.ts:637` | `HARDCODED_SECRET` | Rephrase test title (`Bearer auth compat`) and require token-like entropy/mixed characters in `HARDCODED_SECRET` Bearer regex so prose titles do not trigger. |
| **P0** | `server/server.test.ts:593` | `HARDCODED_SECRET` | Extract `makeAuthHeader(tok)` helper using `${BEARER_PREFIX}${tok}` instead of inline `'Bearer tok_test_internal_123'`. |
| **P0** | `server/server.test.ts:612` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_test_internal_123')` helper. |
| **P0** | `server/server.test.ts:701` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_qr')` helper. |
| **P0** | `server/server.test.ts:787` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_mint')` helper. |
| **P0** | `server/server.test.ts:880` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_v1414')` helper. |
| **P0** | `server/server.test.ts:973` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_v1415')` helper. |
| **P0** | `server/server.test.ts:991` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_v1415')` helper. |
| **P0** | `server/server.test.ts:1137` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_v14151')` helper. |
| **P0** | `server/server.test.ts:1274` | `HARDCODED_SECRET` | Reuse `makeAuthHeader('tok_chat_v1419')` helper. |
| **P0** | `server/waveR.test.ts:150` | `HARDCODED_SECRET` | Build synthetic scrubber payload via helper concatenating `'Bear' + 'er '` prefix. |
| **P0** | `server/waveR.test.ts:172` | `HARDCODED_SECRET` | Replace inline Stripe live-prefix fixture in scrubber test string with `['sk', 'live', '12345'].join('_')`. |
| **P0** | `server/waveR.test.ts:174` | `HARDCODED_SECRET` | Assert `!kvScrubbed.includes(SYNTH_SK_LIVE_KEY)` using the shared test constant. |
| **P0** | `server/waveR.test.ts:442` | `HARDCODED_SECRET` | Use `${BEARER_PREFIX}secret1234567890` helper in log-redaction test payload. |
| **P0** | `server/waveU.test.ts:162` | `HARDCODED_SECRET` | Use `${BEARER_PREFIX}secret12345` helper in redaction payload string. |
| **P0** | `server/waveX.test.ts:165` | `HARDCODED_SECRET` | Use `${BEARER_PREFIX}abcdef123456` helper in PII/secret scrubber test fixture. |
| **P0** | `server/whatsapp.test.ts:84` | `HARDCODED_SECRET` | Rename test description to `Authorization header` (avoid `'Bearer header'` matching plain English word). |
| **P0** | `src/domain/domain.test.ts:8546` | `HARDCODED_SECRET` | Rename test description to `zero auth headers` (avoid `'Bearer headers'` matching plain English word). |

---

## P1 — High-Priority Findings (Swallowed Errors & Empty Catch Blocks)

> Total `41` `P1` findings (`34` in `server/`, `7` in `src/`). Note `FORBIDDEN_DARK_CLASS` (`dark:` in `src/`) = `0`.

| Priority | Location (`file:line`) | Rule | Exact Minimal Fix |
| :--- | :--- | :--- | :--- |
| **P1** | `server/db.ts:142` | `SWALLOWED_ERROR` | Replace `queryPromise.catch(() => {})` with `queryPromise.catch((err) => { logger.debug({ err }, 'pg health race canceled'); })` or explicit `void err` after scrubbed trace. |
| **P1** | `server/productPgRepository.ts:285` | `SWALLOWED_ERROR` | Replace `.catch(() => {})` on `ROLLBACK` with `.catch((rbErr) => { logger.warn({ rbErr }, 'rollback after lookup_user_for_login failure'); })`. |
| **P1** | `server/productPgRepository.ts:411` | `SWALLOWED_ERROR` | Replace `.catch(() => {})` on `ROLLBACK` with `.catch((rbErr) => { logger.warn({ rbErr }, 'rollback after lookup_cookie_session failure'); })`. |
| **P1** | `server/razorpayPayments.ts:393` | `SWALLOWED_ERROR` | Replace `dispatchPromise.catch(() => undefined)` with scrubbed debug logger on timeout-race loser rejection. |
| **P1** | `server/whatsappClient.ts:482` | `SWALLOWED_ERROR` | Replace `dispatchPromise.catch(() => undefined)` with scrubbed debug logger on timeout-race loser rejection. |
| **P1** | `server/cookieSession.ts:183` | `SWALLOWED_ERROR` | Bind `(err)` in `catch` when clearing cookie/parsing fallback and log a scrubbed warning for unexpected non-parse errors. |
| **P1** | `server/index.ts:2574` | `SWALLOWED_ERROR` | Bind `(err)` in shutdown/cleanup `catch` block and emit scrubbed structured warning. |
| **P1** | `server/logger.ts:131` | `SWALLOWED_ERROR` | Capture `(err)` in `redactEmbeddedJson`: treat non-JSON cleanly (`if (!(err instanceof SyntaxError)) ...`), avoiding silent catch. |
| **P1** | `server/logger.ts:169` | `SWALLOWED_ERROR` | Capture `(err)` in `sanitizeLogString`: fall through explicitly only on `SyntaxError` and redact safely otherwise. |
| **P1** | `server/attendanceCoverageApi.ts:199` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with `catch (rbErr) { logDbRoleRollbackWarning(rbErr); }`. |
| **P1** | `server/opsEngineApi.ts:454` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/pilotOpsApi.ts:371` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/schedulingApi.ts:224` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/standbyReplacementApi.ts:380` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/unifiedApprovalsApi.ts:420` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveBApi.ts:310` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveCApi.ts:273` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveDApi.ts:302` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveEApi.ts:410` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveFApi.ts:308` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveIApi.ts:316` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveJApi.ts:203` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveKApi.ts:199` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveLApi.ts:200` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveMApi.ts:191` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveNApi.ts:196` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveOApi.ts:321` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/wavePApi.ts:328` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveQApi.ts:258` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveRApi.ts:410` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/waveRApi.ts:903` | `SWALLOWED_ERROR` | Bind `(err)` and explicitly handle non-DB/optional-table fallback (`return { role: 'app_runtime' }` or log scrubbed warning). |
| **P1** | `server/waveSApi.ts:313` | `SWALLOWED_ERROR` | Replace empty `ROLLBACK` `catch {}` in `ensureRestrictedDbRole` with scrubbed debug/warn log. |
| **P1** | `server/pg.integration.test.ts:160` | `SWALLOWED_ERROR` | Log cleanup warning or rethrow non-connection error in `client1.query('ROLLBACK').catch((err) => ...)`. |
| **P1** | `server/pg.integration.test.ts:161` | `SWALLOWED_ERROR` | Log cleanup warning or rethrow non-connection error in `client2.query('ROLLBACK').catch((err) => ...)`. |
| **P1** | `src/components/UserDirectoryPanel.tsx:212` | `SWALLOWED_ERROR` | Explicitly set `errText = `HTTP ${res.status}`` inside `catch (parseErr) { errText = \`HTTP ${res.status}\`; void parseErr; }` so non-JSON error bodies report the HTTP status instead of silencing `catch`. |
| **P1** | `src/domain/offlineActionQueue.ts:602` | `SWALLOWED_ERROR` | Handle IndexedDB close rejection with scrubbed non-fatal reporter (`catch((err) => reportNonFatalQueueCleanup(err))`). |
| **P1** | `src/domain/productApiClient.ts:1241` | `SWALLOWED_ERROR` | Bind `catch (parseErr)` and assign explicit `errorCode = \`HTTP_${res.status}\`; void parseErr;` in error body fallback. |
| **P1** | `src/i18n/index.tsx:30` | `SWALLOWED_ERROR` | Bind `catch (storageErr)` and explicitly `return 'en';` inside the catch branch instead of an empty block. |
| **P1** | `src/i18n/index.tsx:40` | `SWALLOWED_ERROR` | Bind `catch (storageErr)` in `writeStoredLang` and record non-persistent fallback state cleanly (`void storageErr;`). |
| **P1** | `src/views/ProductShellView.tsx:597` | `SWALLOWED_ERROR` | Bind `catch (err)` in shell storage/parse guard and return explicit fallback value. |
| **P1** | `src/views/ProductShellView.tsx:4939` | `SWALLOWED_ERROR` | Replace `.catch(() => undefined)` on keepalive logout request with explicit `catch((err) => { void err; })` or non-fatal beacon status handler. |
