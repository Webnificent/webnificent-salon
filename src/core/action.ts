import { ZodError } from "zod";
import { UserError } from "./errors";

export type ActionState = { error?: string; ok?: string; fieldErrors?: Record<string, string> } | null;

/**
 * Wrap a server action so expected failures (validation, permissions, clashes) come back as
 * friendly messages instead of crashing the page. Unexpected errors are logged and hidden.
 */
export async function safe(fn: () => Promise<ActionState | void>): Promise<ActionState> {
  try {
    return (await fn()) ?? { ok: "Saved." };
  } catch (e) {
    if (isRedirect(e)) throw e;
    if (e instanceof UserError) return { error: e.message };
    // read-only transaction (view-only demo session) attempted a write
    if ((e as { code?: string })?.code === "25006") return { error: "This is a view-only demo, so changes aren't saved." };
    if (e instanceof ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of e.issues) fieldErrors[i.path.join(".")] ??= i.message;
      return { error: e.issues[0]?.message ?? "Please check the form.", fieldErrors };
    }
    console.error(e);
    return { error: "Something went wrong. Please try again." };
  }
}

function isRedirect(e: unknown) {
  const d = (e as { digest?: string })?.digest;
  return typeof d === "string" && (d.startsWith("NEXT_REDIRECT") || d.startsWith("NEXT_NOT_FOUND") || d.startsWith("NEXT_HTTP_ERROR"));
}

export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const bool = (f: FormData, k: string) => f.get(k) === "on" || f.get(k) === "true";
export const int = (f: FormData, k: string, d = 0) => {
  const n = Number(f.get(k));
  return Number.isFinite(n) ? Math.round(n) : d;
};
/** "12.50" -> 1250 */
export const pence = (f: FormData, k: string) => {
  const v = str(f, k).replace(/[£,\s]/g, "");
  if (!v) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UserError("Enter a valid amount.");
  return Math.round(n * 100);
};
