import { NextResponse, type NextRequest } from "next/server";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { isClerkConfigured } from "@/lib/env";

const isPublicRoute = createRouteMatcher([
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/access-denied",
  "/api/health",
  "/api/agent(.*)",
  "/api/mcp(.*)",
  "/api/proposals(.*)",
  "/api/messages(.*)",
  "/api/public-briefs(.*)",
  "/api/folk/reconcile",
  "/api/gold-lists/sync-folk",
  "/api/contacts/sync-folk",
]);

const clerkHandler = clerkMiddleware(async (auth, req) => {
  if (isPublicRoute(req)) return;
  // Browser pages should lead signed-out visitors to our local sign-in page.
  // Preserve Clerk's original protection for API and RPC calls.
  const path = req.nextUrl.pathname;
  const machineRoute = /^(?:\/api|\/trpc)(?:\/|$)/.test(path);
  if (!machineRoute && !(await auth()).userId) {
    return NextResponse.redirect(new URL("/sign-in", req.url));
  }
  await auth.protect();
});

export function proxy(request: NextRequest, event: unknown) {
  if (!isClerkConfigured()) {
    return NextResponse.next();
  }
  return clerkHandler(request, event as never);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
