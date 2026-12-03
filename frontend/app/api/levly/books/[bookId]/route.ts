import { connection } from "next/server";
import { loadBook } from "@/lib/levly/data";
import { respond } from "@/lib/levly/respond";

export async function GET(_req: Request, ctx: { params: Promise<{ bookId: string }> }) {
  await connection();
  const { bookId } = await ctx.params;
  return respond(await loadBook(bookId));
}
