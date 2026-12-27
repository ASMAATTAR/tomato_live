import { config } from "dotenv";

config({ path: ".env.local" });

async function main() {
  const { runDispatchWorker } = await import("../src/lib/dispatchWorker");
  await runDispatchWorker();
}

main().catch(error => {
  console.error("Tomato Live dispatch worker stopped:", error);
  process.exitCode = 1;
});
