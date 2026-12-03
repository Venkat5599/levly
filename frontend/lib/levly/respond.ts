// Shared JSON response for the /api/levly handlers: bigint-free bodies, 10 second caching.
import { CACHE_SECONDS } from "@/lib/levly/data";

export function respond(body: unknown): Response {
  return Response.json(body, {
    headers: { "Cache-Control": `public, max-age=${CACHE_SECONDS}, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=${CACHE_SECONDS}` },
  });
}
