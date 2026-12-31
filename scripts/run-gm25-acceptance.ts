import { runGm25AcceptanceAndChaosSuite, verifyAcceptanceReceipt } from '../server/gm25/gm25AcceptanceRunner';

const run = await runGm25AcceptanceAndChaosSuite();
const verification = verifyAcceptanceReceipt(run.receipt);
console.log(JSON.stringify({ scope: 'DETERMINISTIC_DOMAIN_CONTRACT_ONLY_NOT_PG16_BROWSER_OR_PROVIDER', receipt: run.receipt, verification }, null, 2));
if (!run.ok || !verification.ok) process.exitCode = 1;
