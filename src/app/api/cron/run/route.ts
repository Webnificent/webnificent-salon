import { safeEqual } from "@/core/crypto";
import { runJobs } from "@/core/jobs";

/** For hosts without a long-running worker: call every minute with Authorization: Bearer CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response("Unauthorized", { status: 401 });
  return Response.json(await runJobs());
}
