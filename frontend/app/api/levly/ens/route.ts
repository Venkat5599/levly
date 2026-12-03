import { connection } from "next/server";
import { loadEns } from "@/lib/levly/data";
import { respond } from "@/lib/levly/respond";

export async function GET() {
  await connection();
  return respond(await loadEns());
}
