import { hash, verify } from "@node-rs/argon2";
import { UserError } from "../errors";

export async function hashPassword(pw: string) {
  checkPasswordStrength(pw);
  return hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(stored: string | null, pw: string) {
  if (!stored) {
    // constant-ish time when user has no password
    await hash(pw).catch(() => {});
    return false;
  }
  try {
    return await verify(stored, pw);
  } catch {
    return false;
  }
}

export function checkPasswordStrength(pw: string) {
  if (pw.length < 10) throw new UserError("Password must be at least 10 characters.");
  if (pw.length > 200) throw new UserError("Password is too long.");
  if (!/[a-zA-Z]/.test(pw) || !/[0-9\W]/.test(pw)) throw new UserError("Use a mix of letters and numbers or symbols.");
}
