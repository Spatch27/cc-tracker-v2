import { describe, expect, it, vi } from "vitest";
import {
  FolkApiError,
  FolkRestClient,
  searchFolkPeople,
} from "@/lib/folk/client";

describe("FolkRestClient", () => {
  it("sends Authorization Bearer header and parses cursor pagination", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("https://api.folk.app/v1/people");
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        "Bearer test-secret-token",
      );
      return new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "per_1",
                fullName: "Jane Doe",
                emails: ["jane@acme.com"],
              },
            ],
            pagination: {
              nextLink: "https://api.folk.app/v1/people?cursor=cur_2",
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = new FolkRestClient({
      apiKey: "test-secret-token",
      fetchFn: fetchMock as unknown as typeof fetch,
      baseDelayMs: 1,
    });

    const res = await client.listPeople({ limit: 10 });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.id).toBe("per_1");
    expect(res.pagination?.nextCursor).toBe("cur_2");
  });

  it("retries on HTTP 429 and never leaks the API key in errors", async () => {
    const secret = "folk_super_secret_98765";
    let attempts = 0;

    const fetchMock = vi.fn(async () => {
      attempts += 1;
      if (attempts < 2) {
        return new Response("Rate limited", {
          status: 429,
          headers: { "Retry-After": "0" },
        });
      }
      return new Response(
        JSON.stringify({ data: { items: [], pagination: {} } }),
        { status: 200 },
      );
    });

    const client = new FolkRestClient({
      apiKey: secret,
      fetchFn: fetchMock as unknown as typeof fetch,
      baseDelayMs: 1,
      maxRetries: 3,
    });

    const result = await client.listGroups();
    expect(attempts).toBe(2);
    expect(result.items).toEqual([]);

    const failingFetch = vi.fn(async () => new Response("Unauthorized", { status: 401 }));
    const failClient = new FolkRestClient({
      apiKey: secret,
      fetchFn: failingFetch as unknown as typeof fetch,
      baseDelayMs: 1,
    });

    try {
      await failClient.listUsers();
      expect.unreachable("Expected FolkApiError");
    } catch (err) {
      expect(err).toBeInstanceOf(FolkApiError);
      expect((err as Error).message).not.toContain(secret);
    }
  });

  it("uses singular custom-fields paths and entity.id query param for interactions", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({ data: { items: [], pagination: {} } }),
        { status: 200 },
      );
    });

    const client = new FolkRestClient({
      apiKey: "test-secret",
      fetchFn: fetchMock as unknown as typeof fetch,
      baseDelayMs: 1,
    });

    await client.listGroupCustomFields("grp_123", "person");
    await client.listInteractions({
      entityId: "per_456",
      timeframe: "past",
      importedTypes: "email",
    });

    expect(requestedUrls[0]).toBe(
      "https://api.folk.app/v1/groups/grp_123/custom-fields/person",
    );
    expect(requestedUrls[1]).toContain("entity.id=per_456");
    expect(requestedUrls[1]).toContain("importedTypes=email");
  });

  it("forwards filter params on listPeople and resolves searches via server-side filters", async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);
      if (urlStr.includes("filter%5BfullName%5D%5Blike%5D")) {
        return new Response("Unsupported operator", { status: 422 });
      }
      return new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "per_target",
                fullName: "Taylor Morgan",
                emails: ["taylor@ferry.test"],
                companies: [{ id: "cmp_1", name: "Channel Ferries" }],
              },
            ],
            pagination: {},
          },
        }),
        { status: 200 },
      );
    });

    const client = new FolkRestClient({
      apiKey: "test-secret",
      fetchFn: fetchMock as unknown as typeof fetch,
      baseDelayMs: 1,
    });

    const result = await searchFolkPeople(client, "Taylor Morgan");
    expect(result.strategy).toBe("server_filter");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe("per_target");
    expect(requestedUrls[0]).toContain("combinator=or");
    expect(requestedUrls[1]).toContain("filter%5BfullName%5D%5Bcontains%5D=Taylor+Morgan");
  });

  it("parses Folk interactions with dateTime, type='message', and object email content", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: "int_pc_1",
                type: "message",
                dateTime: "2026-12-07T12:00:00Z",
                title: "Postcard sent",
                content: "Sent Christmas postcard to CMO",
              },
              {
                id: "int_email_obj",
                type: "email",
                importedType: "email",
                dateTime: "2026-12-10T09:30:00Z",
                content: {
                  subject: "CMO Breakfast Invite",
                  snippet: "Hi Patricia, would love to invite you...",
                },
              },
            ],
            pagination: {},
          },
        }),
        { status: 200 },
      ),
    );

    const client = new FolkRestClient({
      apiKey: "test-secret",
      fetchFn: fetchMock as unknown as typeof fetch,
      baseDelayMs: 1,
    });

    const res = await client.listInteractions({ entityId: "per_123" });
    expect(res.items).toHaveLength(2);
    expect(res.items[0]?.dateTime).toBe("2026-12-07T12:00:00Z");
    expect(res.items[0]?.type).toBe("message");
    expect(res.items[1]?.content).toEqual({
      subject: "CMO Breakfast Invite",
      snippet: "Hi Patricia, would love to invite you...",
    });
  });

  it("blocks non-GET Folk CRM mutations in Preview / read-only mode while allowing reads", async () => {
    const prevVercelEnv = process.env.VERCEL_ENV;
    const prevReadOnly = process.env.FOLK_READ_ONLY;
    const prevAllowPreview = process.env.FOLK_ALLOW_PREVIEW_WRITES;

    process.env.VERCEL_ENV = "preview";
    delete process.env.FOLK_READ_ONLY;
    delete process.env.FOLK_ALLOW_PREVIEW_WRITES;

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { items: [], pagination: {} } }), {
        status: 200,
      }),
    );

    const client = new FolkRestClient({
      apiKey: "test-secret",
      fetchFn: fetchMock as unknown as typeof fetch,
      baseDelayMs: 1,
    });

    try {
      await client.listPeople({ limit: 5 });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await expect(
        client.createPerson({ fullName: "Preview Test" }),
      ).rejects.toThrow(/Preview \/ read-only mode/i);
      await expect(
        client.updatePerson("per_1", { jobTitle: "CMO" }),
      ).rejects.toThrow(/Preview \/ read-only mode/i);
      await expect(
        client.updateCompany("cmp_1", { name: "Acme" }),
      ).rejects.toThrow(/Preview \/ read-only mode/i);
      await expect(
        client.createNote({
          entityId: "per_1",
          entityType: "person",
          content: "Note",
        }),
      ).rejects.toThrow(/Preview \/ read-only mode/i);
      await expect(
        client.createInteraction({
          entity: { id: "per_1", object: "person" },
          datetime: "2026-12-17T12:00:00Z",
          title: "Email",
          content: "Hi",
          activityType: "email",
        }),
      ).rejects.toThrow(/Preview \/ read-only mode/i);

      // No POST/PATCH calls ever reached fetch
      expect(fetchMock).toHaveBeenCalledTimes(1);

      process.env.VERCEL_ENV = "production";
      process.env.FOLK_READ_ONLY = "true";
      await expect(
        client.updatePerson("per_1", { jobTitle: "CMO" }),
      ).rejects.toThrow(/Preview \/ read-only mode/i);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercelEnv;
      if (prevReadOnly === undefined) delete process.env.FOLK_READ_ONLY;
      else process.env.FOLK_READ_ONLY = prevReadOnly;
      if (prevAllowPreview === undefined) delete process.env.FOLK_ALLOW_PREVIEW_WRITES;
      else process.env.FOLK_ALLOW_PREVIEW_WRITES = prevAllowPreview;
    }
  });
});
