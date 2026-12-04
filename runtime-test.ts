import { GhalamRuntime } from "./core/runtime/ghalam-runtime";

async function main(): Promise<void> {
  const runtime = new GhalamRuntime();
  console.log(runtime.start("GHALAM_FURNITURE_001", "مبلمان قلم", "tenant-001"));
  console.log(await runtime.message("tenant-001", "customer-001", "قیمت میز مدیریت چنده؟"));
}

void main().catch((error: unknown) => {
  console.error("RUNTIME TEST FAILED", error);
  process.exitCode = 1;
});
