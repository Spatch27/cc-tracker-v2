import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, protect } = vi.hoisted(() => {
  const protect = vi.fn();
  const auth = Object.assign(vi.fn(), { protect });
  return { auth, protect };
});
vi.mock("@clerk/nextjs/server", async (importOriginal) => {
  const original = await importOriginal<typeof import("@clerk/nextjs/server")>();
  return {
    ...original,
    clerkMiddleware: (handler: (a: typeof auth, req: NextRequest) => unknown) =>
      (req: NextRequest) => handler(auth, req),
  };
});
import { proxy } from "@/proxy";

describe("Clerk proxy route policy", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "test");
    vi.stubEnv("CLERK_SECRET_KEY", "test");
    auth.mockReset().mockResolvedValue({ userId: null });
    protect.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());
  const request = (path: string) => proxy(new NextRequest("https://tracker.example" + path), undefined);
  it.each(["/", "/this-week", "/opportunities", "/warm-list", "/admin"])(
    "redirects signed-out browser page %s to sign-in", async (path) => {
      const result = await request(path);
      expect(result).toBeInstanceOf(Response);
      expect((result as Response).status).toBe(307);
      expect((result as Response).headers.get("location")).toBe("https://tracker.example/sign-in");
      expect(protect).not.toHaveBeenCalled();
    },
  );
  it.each(["/api/admin/migrate", "/trpc/example"])("keeps Clerk protection for %s", async (path) => {
    await request(path);
    expect(protect).toHaveBeenCalledOnce();
    expect(auth).not.toHaveBeenCalled();
  });
  it.each([
    "/sign-in",
    "/api/health",
    "/api/mcp",
    "/api/contacts/sync-folk",
    "/api/public-briefs/abc123def456",
    "/api/public-briefs/abc123def456/respond",
  ])(
    "retains existing public-route policy for %s", async (path) => {
      await request(path);
      expect(protect).not.toHaveBeenCalled();
      expect(auth).not.toHaveBeenCalled();
    },
  );
  it("preserves protection for signed-in founders", async () => {
    auth.mockResolvedValue({ userId: "user_test" });
    await request("/");
    expect(protect).toHaveBeenCalledOnce();
  });
});
