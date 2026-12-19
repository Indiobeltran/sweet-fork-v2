import { type NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { buildCanonicalTrailingSlashRedirectUrl } from "@/lib/public-seo";
import { updateSession } from "@/lib/supabase/middleware";

function isPreviewOrTemporaryHost(hostname: string) {
  return (
    hostname.endsWith(".netlify.app") ||
    hostname.endsWith(".vercel.app") ||
    hostname.includes("--")
  );
}

function getRequestHostname(request: NextRequest) {
  return (request.headers.get("host") ?? request.nextUrl.hostname)
    .split(":")[0]
    .toLowerCase();
}

function retiredUrlMiddlewareResponse() {
  return new NextResponse("This legacy URL has been retired.", {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
    },
    status: 410,
  });
}

export async function middleware(request: NextRequest) {
  if (
    request.nextUrl.pathname === "/category/" ||
    request.nextUrl.pathname === "/product/"
  ) {
    return retiredUrlMiddlewareResponse();
  }

  if (request.nextUrl.pathname.length > 1 && request.nextUrl.pathname.endsWith("/")) {
    const response = NextResponse.redirect(
      buildCanonicalTrailingSlashRedirectUrl(
        request.nextUrl.pathname,
        request.nextUrl.search,
      ),
      308,
    );

    if (isPreviewOrTemporaryHost(getRequestHostname(request))) {
      response.headers.set("X-Robots-Tag", "noindex, nofollow");
    }

    return response;
  }

  let response = NextResponse.next({ request });

  if (request.nextUrl.pathname.startsWith("/admin")) {
    const session = await updateSession(request);
    response = session.response;

    // Signed-out tap on a decision link (from Forky's email): come back to it after sign-in.
    if (session.signedIn === false && request.nextUrl.pathname.startsWith("/admin/decisions")) {
      const loginUrl = new URL("/admin/login", request.url);
      loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
      response = NextResponse.redirect(loginUrl);
    }
  }

  if (isPreviewOrTemporaryHost(getRequestHostname(request))) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|brand/|placeholders/).*)"],
};
