/**
 * Small deployments (one web instance, no separate worker process) can set RUN_JOBS_IN_PROCESS=1 to run
 * reminders, deposit-hold expiry and trial expiry inside the web server every 60 seconds.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.RUN_JOBS_IN_PROCESS !== "1") return;
  const { runJobs } = await import("./core/jobs");
  setInterval(() => {
    runJobs().catch((e) => console.error("[jobs]", e));
  }, 60_000).unref();
}
