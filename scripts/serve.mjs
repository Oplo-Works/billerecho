import { createBankServer, createUtilityServer, listen } from "../src/servers.mjs";
// Two origins on one machine: different host names so cookies/origins stay separate.
const bank = createBankServer();
const utility = createUtilityServer();
console.log("Demo Bank:      ", await listen(bank.server, "127.0.0.1", 4173));
console.log("Demo Utility Co.:", await listen(utility.server, "localhost", 4174));
console.log("Open http://127.0.0.1:4173/ and use Allow and verify.");
