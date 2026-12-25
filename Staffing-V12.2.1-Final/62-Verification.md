# Reproduce V12.2.1

Extract the single delivery ZIP into a fresh folder. Start with START-HERE.html. The interface works without a server. Markdown files can be read in a text editor. Use synthetic data only. The SQL, browser walkthrough and financial model are independent tests. No deployed application connects them.

## Local checks

From this folder with Python 3.10 or later, run `python -B check.py`. It verifies listed files, links, seven financial tests, buyer price boundaries, selected operations examples and API/SQL structure. The model prints scenario results. The evidence folder records prior V12.2.1 runs. See evidence/final.txt for the consolidation checks. To change assumptions, work on a copy. The checksum list detects ordinary changes and provides no proof of authorship.

Run `python -B baseline.py` separately with Node 24 and Python. It checks 63 supplied V12.2 hashes and runs 18 historical tests from the unpacked source. The main check.py command runs all 18 earlier Python checks directly. V12.2's extensionless imports fail direct Node execution. The runner adds .ts to relative domain imports only in a temporary directory. Historical tests include superseded policies. Their success establishes reproducibility only. The original React frontend was not rebuilt.

## Optional integration tests

- Browser smoke test used Python Playwright 1.62.0 and Chromium 131.0.6778.0 offline. Install Playwright and use a locally approved Chromium executable via BROWSER_BIN or chromium on PATH. Run `python lab/browser.py`. It exercises both layout sizes, reset, booking cap, cancellation, five role views, a report and three margin examples. No device accessibility certification.
- Database tests used PostgreSQL 16.14, Node 24 and pg 8.23.1. Prepare a fresh disposable local PostgreSQL cluster with no other data or users and install the Node pg dependency in a separate working copy via `npm install --ignore-scripts --no-save pg@8.23.1`. Set PGHOST to 127.0.0.1, PGPORT, PGDATABASE, PGUSER and local authentication for this temporary administrator. Set DISPOSABLE_TRIAL=YES only in that test shell. Run `node lab/races.cjs`. It creates and drops a schema and creates trial roles inside a rollback. Dispose of the whole cluster after testing, including on failure. The first down.sql entry in the recorded log cleans up an earlier test before the five fresh cycles.
- Five cycles exercised six two-session conflicts each, seed, negative role tests, balance checks, command rollback and teardown. A prior worker-overlap run produced PostgreSQL 40P01. The revised runner aborts and retries the complete transaction at most twice on 40P01 or 40001. An unresolved retry fails the run. The final cycles exercised 40001 retries. The deadlock itself did not recur in those cycles. A live server must reauthorize on retries, bind keys to normalized payloads, preserve the original result and prevent duplicate side effects. The test verifies database uniqueness only. No sustained load, recovery-time guarantee, provider integration or external security assessment.

## Review record

Three separate AI reviewers examined the original package, wrote discipline-specific corrections and reviewed the revised scope. All accepted fictional testing subject to isolation. The final packaging pass added the standalone quote screen, retry handling, decision links and instructions. Those additions were checked locally. No external auditor has certified the package. Older decisions remain historical. The updated checks and chapter navigation are verified separately for this consolidation. Never carry forward their GO labels or test data as proof of readiness.
