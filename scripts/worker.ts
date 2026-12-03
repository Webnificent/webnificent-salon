import { runJobs } from "../src/core/jobs";

/** Long-running worker: reminders, deposit hold expiry, housekeeping. */
let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

async function loop() {
  console.log("[worker] started");
  while (!stopping) {
    try {
      const r = await runJobs();
      if (r.sent || r.expired || r.trialsEnded) console.log("[worker]", new Date().toISOString(), r);
    } catch (e) {
      console.error("[worker] error", e);
    }
    await new Promise((res) => setTimeout(res, 30_000));
  }
  process.exit(0);
}
loop();
