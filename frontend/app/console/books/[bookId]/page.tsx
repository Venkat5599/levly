import { redirect } from "next/navigation";
import { connection } from "next/server";
import { bookShops, buyHref } from "@/lib/levly/insights";

// A book is one shop's product: open that shop's buy page (price protection shows the book).
export default async function BookPage({ params }: { params: Promise<{ bookId: string }> }) {
  await connection();
  const { bookId } = await params;
  const shops = await bookShops();
  const shop = shops[bookId.toLowerCase()];
  redirect(shop ? buyHref(shop) : "/console");
}
