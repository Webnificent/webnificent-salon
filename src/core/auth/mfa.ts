import { generateSecret, generateURI, verify } from "otplib";
import QRCode from "qrcode";
import { decrypt, encrypt } from "../crypto";

export function newMfaSecret() {
  return generateSecret();
}

export async function mfaQr(email: string, secret: string) {
  const uri = generateURI({ issuer: "Webnificent", label: email, secret });
  return QRCode.toDataURL(uri, { margin: 1, width: 220 });
}

export async function checkTotp(secret: string, token: string) {
  const clean = token.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  const r = await verify({ secret, token: clean, epochTolerance: 30 });
  return r.valid;
}

export const sealSecret = encrypt;
export const openSecret = decrypt;
