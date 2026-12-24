import { NextResponse, type NextRequest } from "next/server";

import { isUuid } from "@/lib/search-params";

/**
 * Answers a malformed paper ID with a real HTTP 404. The page cannot: Next.js has already sent
 * the prerendered shell with status 200 by the time the page calls notFound().
 */
export function proxy(request: NextRequest): NextResponse {
  const id = request.nextUrl.pathname.split("/")[2] ?? "";
  return isUuid(id) ? NextResponse.next() : NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404 });
}

export const config = { matcher: "/papers/:id" };
