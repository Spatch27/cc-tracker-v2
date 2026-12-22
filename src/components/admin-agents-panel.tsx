"use client";

import { useState } from "react";
import { KeyRound, Plus, ShieldOff } from "lucide-react";
import { AGENT_SCOPES, type AgentScope } from "@/lib/agent-scopes";

export interface AgentListItem {
  id: string;
  name: string;
  description: string | null;
  tokenPrefix: string;
  scopes: string[];
  founderUserId: string | null;
  founderName?: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export function AdminAgentsPanel({
  initialAgents,
  founderName,
  founderId,
  dbReady,
}: {
  initialAgents: AgentListItem[];
  founderName: string;
  founderId: string | null;
  dbReady: boolean;
}) {
  const [agents, setAgents] = useState<AgentListItem[]>(initialAgents);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [personal, setPersonal] = useState(true);
  const [selectedScopes, setSelectedScopes] = useState<AgentScope[]>([
    "read:context",
  ]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggleScope(scope: AgentScope) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNewToken(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mode: personal ? "personal" : "workspace",
          description: description || null,
          scopes: selectedScopes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create agent token");
        return;
      }
      setNewToken(data.rawToken);
      setAgents((prev) => [data.agent, ...prev]);
      setName("");
      setDescription("");
    } catch {
      setError("Network error creating agent identity");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/agents/${id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to revoke agent");
        return;
      }
      setAgents((prev) =>
        prev.map((a) =>
          a.id === id ? { ...a, revokedAt: data.agent.revokedAt } : a,
        ),
      );
    } catch {
      setError("Network error revoking agent");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-surface p-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-foreground">
            Agent connections
          </h2>
          <span className="rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-mono text-muted">
            JSON-RPC 2.0
          </span>
        </div>
        <p className="text-xs text-muted leading-relaxed">
          Connect an agent to{" "}
          <code className="font-mono text-foreground">/api/mcp</code> using{" "}
          <code className="font-mono text-foreground">
            Authorization: Bearer &lt;agent-token&gt;
          </code>
          . Call <code>get_agent_access</code> to check the connection and its
          permissions.
        </p>
        <p className="text-xs text-warning">
          All specialists using the same token share its permissions and appear
          as one connection in the audit log. Check which specialists can use it
          before enabling research writes.
        </p>
      </div>

      {!dbReady && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
          Database is not yet connected/migrated. Configure{" "}
          <code className="font-mono">DATABASE_URL</code> and run{" "}
          <code className="font-mono">npm run db:push</code> to manage agent
          identities.
        </div>
      )}

      {newToken && (
        <div className="rounded-xl border border-success/40 bg-success/10 p-4 space-y-2">
          <p className="text-sm font-medium text-success">
            Agent token created — copy it now (shown only once):
          </p>
          <pre className="rounded-lg bg-background p-3 text-xs font-mono text-foreground overflow-x-auto">
            {newToken}
          </pre>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
          {error}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-border bg-surface p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-medium">Issue Scoped Agent Token</h2>
        </div>

        <label className="block text-sm">
          Connection type
          <select
            className="mt-1 block rounded-lg bg-surface-elevated p-2 max-w-full"
            disabled={busy}
            value={personal ? "personal" : "workspace"}
            onChange={(e) => {
              setPersonal(e.target.value === "personal");
              setSelectedScopes(["read:context"]);
              setNewToken(null);
              setError(null);
            }}
          >
            <option value="personal">Personal · {founderName}</option>
            <option value="workspace">Workspace · operational access</option>
          </select>
        </label>
        {personal ? (
          <p className="text-xs text-muted">
            Works for {founderName}. Reads your weekly plan, risks and
            opportunities, your research watchlist and shared relationship
            context. Can hold both research writes (
            <code>write:intelligence</code>) and operational permissions (
            <code>propose:research</code>, <code>draft:message</code>,{" "}
            <code>log:activity</code>, <code>manage:actions</code>) on a single
            token. Issue a separate token for each connection you want to
            attribute independently.
          </p>
        ) : (
          <p className="text-xs text-warning">
            Workspace credentials can access both founders’ work through the
            selected permissions. Use only for existing operational workflows.
            They cannot submit prospect research.
          </p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-muted block">Agent Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My research assistant"
              className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-muted block">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional purpose note"
              className="w-full rounded-lg border border-border bg-surface-elevated px-3 py-2 text-sm text-foreground focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted">Allowed Scopes</span>
            {personal && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="text-xs text-accent hover:underline"
                  onClick={() =>
                    setSelectedScopes([
                      "read:context",
                      "write:intelligence",
                      "propose:research",
                      "draft:message",
                      "log:activity",
                      "manage:actions",
                    ])
                  }
                >
                  Full Claude assistant
                </button>
                <button
                  type="button"
                  className="text-xs text-accent hover:underline"
                  onClick={() =>
                    setSelectedScopes(["read:context", "write:intelligence"])
                  }
                >
                  Research only
                </button>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {AGENT_SCOPES.filter((s) =>
              personal ? true : s !== "write:intelligence",
            ).map((scope) => {
              const checked = selectedScopes.includes(scope);
              return (
                <button
                  key={scope}
                  type="button"
                  disabled={busy || (personal && scope === "read:context")}
                  aria-pressed={checked}
                  onClick={() => toggleScope(scope)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-mono transition-colors ${
                    checked
                      ? "border-accent bg-accent/15 text-accent"
                      : "border-border bg-surface-elevated text-muted hover:text-foreground"
                  }`}
                >
                  {scope}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={
            busy ||
            !dbReady ||
            !founderId ||
            !name.trim() ||
            selectedScopes.length === 0
          }
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-foreground disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          {busy ? "Issuing..." : "Issue Token"}
        </button>
      </form>

      <div className="rounded-xl border border-border bg-surface p-5 space-y-3">
        <h2 className="text-sm font-medium">Registered Agent Identities</h2>
        {(() => {
          const activeAgents = agents.filter((a) => !a.revokedAt);
          const revokedAgents = agents.filter((a) => !!a.revokedAt);
          const renderAgent = (agent: AgentListItem) => (
            <div
              key={agent.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border bg-surface-elevated p-3.5"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium">{agent.name}</span>
                  <code className="text-xs font-mono text-muted">
                    {agent.tokenPrefix}…
                  </code>
                  {agent.revokedAt ? (
                    <span className="rounded-full bg-danger/15 text-danger px-2 py-0.5 text-[11px]">
                      Revoked
                    </span>
                  ) : (
                    <span className="rounded-full bg-success/15 text-success px-2 py-0.5 text-[11px]">
                      Active
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted">
                  {agent.founderUserId
                    ? "Personal · " +
                      (agent.founderUserId === founderId
                        ? founderName
                        : agent.founderName || "Other founder")
                    : "Workspace · no founder restriction"}
                </p>
                {agent.description && (
                  <p className="text-xs text-muted">{agent.description}</p>
                )}
                <p className="text-xs font-mono text-muted">
                  Scopes: {agent.scopes.join(", ")}
                </p>
                <p className="text-[11px] text-muted">
                  Last used:{" "}
                  {agent.lastUsedAt
                    ? new Date(agent.lastUsedAt).toLocaleString("en-GB")
                    : "Never"}
                </p>
              </div>

              {!agent.revokedAt &&
                (!agent.founderUserId ||
                  agent.founderUserId === founderId) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRevoke(agent.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs text-danger hover:bg-danger/20"
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    Revoke
                  </button>
                )}
            </div>
          );

          if (agents.length === 0) {
            return (
              <p className="text-sm text-muted">
                No external agent identities registered yet.
              </p>
            );
          }

          return (
            <>
              {activeAgents.length === 0 ? (
                <p className="text-sm text-muted">No active agent tokens.</p>
              ) : (
                <div className="space-y-2.5">
                  {activeAgents.map(renderAgent)}
                </div>
              )}
              {revokedAgents.length > 0 && (
                <details className="pt-2">
                  <summary className="cursor-pointer text-xs text-muted hover:text-foreground">
                    Revoked tokens ({revokedAgents.length})
                  </summary>
                  <div className="mt-2.5 space-y-2.5 opacity-80">
                    {revokedAgents.map(renderAgent)}
                  </div>
                </details>
              )}
            </>
          );
        })()}
      </div>
    </div>
  );
}
