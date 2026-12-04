import { SalesEngine } from "../sales/engine/sales-engine";

const salesEngine = new SalesEngine();

console.log("SALES ENGINE TEST START");

const result = salesEngine.process("START_SALES");

console.log("SALES RESULT:");
console.log(JSON.stringify(result, null, 2));

if (result.action !== "START_SALES") {
    throw new Error(
        "SALES ENGINE ACTION CONTRACT FAILED"
    );
}

console.log("SALES ENGINE TEST: PASS");
