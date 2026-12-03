"use server";

import { redirect } from "next/navigation";
import { switchSalon } from "@/salon/context";

export async function switchSalonAction(f: FormData) {
  await switchSalon(String(f.get("salonId")));
  redirect("/app");
}
