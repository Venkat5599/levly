import { connection } from "next/server";
import { loadBooks } from "@/lib/levly/data";
import { respond } from "@/lib/levly/respond";

export async function GET() {
  await connection();
  return respond(await loadBooks());
}
