// A small client for Meko, the context engine that holds First Call's memory.
// Meko is reached over MCP (JSON-RPC on HTTP). The key stays on the server: never ship it to a page.
export type MekoConfig = { apiKey: string; datapackId: string; url?: string; fetch?: typeof fetch };

export class MekoError extends Error {
  constructor(message: string, readonly detail?: unknown) { super(message); }
}

export class Meko {
  private session: string | undefined;
  private ready: Promise<void> | undefined;
  private id = 0;
  constructor(private cfg: MekoConfig) {
    if (!cfg.apiKey) throw new MekoError("MEKO_API_KEY is not set");
  }

  /** Calls one Meko tool. The datapack is added for you. Throws if Meko reports an error. */
  async call<T = unknown>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
    await (this.ready ??= this.connect());
    const result = await this.rpc("tools/call", { name: tool, arguments: { datapack_id: this.cfg.datapackId, ...args } }) as
      { isError?: boolean; structuredContent?: unknown; content?: Array<{ type: string; text?: string }> };
    const text = result.content?.find(c => c.type === "text")?.text;
    let body: unknown = result.structuredContent;
    if (body === undefined && text !== undefined) { try { body = JSON.parse(text); } catch { body = text; } }
    // Meko can answer a failed search as a normal result carrying `error`, so an empty list is not proof of nothing stored.
    const failed = result.isError || (typeof body === "object" && body !== null && "error" in body);
    if (failed) throw new MekoError(`Meko ${tool} failed`, body);
    return body as T;
  }

  /** The tools this account can call, with their input schemas. */
  async tools() {
    await (this.ready ??= this.connect());
    return (await this.rpc("tools/list", {}) as { tools: Array<{ name: string; description?: string; inputSchema?: unknown }> }).tools;
  }

  private async connect() {
    await this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "first-call", version: "0.0.1" } });
    await this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  private async rpc(method: string, params: unknown) {
    const id = ++this.id;
    const res = await this.send({ jsonrpc: "2.0", id, method, params });
    const raw = await res.text();
    // The server may answer as plain JSON or as an event stream with one `data:` line per message.
    const messages = (res.headers.get("content-type") ?? "").includes("text/event-stream")
      ? raw.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => JSON.parse(l.slice(5)))
      : [JSON.parse(raw)];
    const reply = messages.find(m => m.id === id);
    if (!reply) throw new MekoError(`Meko gave no reply to ${method}`, raw.slice(0, 300));
    if (reply.error) throw new MekoError(`Meko ${method} failed: ${reply.error.message}`, reply.error);
    return reply.result as unknown;
  }

  private async send(message: unknown) {
    const res = await (this.cfg.fetch ?? fetch)(this.cfg.url ?? "https://mcp.mekodata.ai/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${this.cfg.apiKey}`,
        ...(this.session ? { "mcp-session-id": this.session } : {}),
      },
      body: JSON.stringify(message),
    });
    this.session = res.headers.get("mcp-session-id") ?? this.session;
    if (!res.ok) throw new MekoError(`Meko answered ${res.status}`, (await res.text()).slice(0, 300));
    return res;
  }
}
