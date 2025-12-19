import { test, expect } from "bun:test";
import { createRouterHandler } from "./router";

test("routes by model and lists models", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: any, init?: any) => {
    calls.push({ url: String(input), init });
    const upstream = String(input).includes("minimax") ? "minimax" : "deepseek";
    return new Response(JSON.stringify({ ok: true, upstream }), {
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const config = {
      listen: { host: "127.0.0.1", port: 1, basePath: "/anthropic" },
      providers: {
        deepseek: {
          baseUrl: "http://deepseek/anthropic",
          authToken: "deepseek-token",
          models: [{ id: "deepseek-chat", upstreamModel: "deepseek-chat" }],
        },
        minimax: {
          baseUrl: "http://minimax/anthropic",
          authToken: "minimax-token",
          models: [{ id: "minimax-m2", upstreamModel: "MiniMax-M2" }],
        },
      },
      defaultModel: "deepseek-chat",
      _modelToProvider: new Map([
        ["deepseek-chat", "deepseek"],
        ["minimax-m2", "minimax"],
        ["MiniMax-M2", "minimax"],
      ]),
      _modelToUpstreamModel: new Map([
        ["deepseek-chat", "deepseek-chat"],
        ["minimax-m2", "MiniMax-M2"],
        ["MiniMax-M2", "MiniMax-M2"],
      ]),
      _modelLowerToModel: new Map([
        ["deepseek-chat", "deepseek-chat"],
        ["minimax-m2", "minimax-m2"],
      ]),
    } as const;

    const handler = createRouterHandler(config);

    const listRes = await handler(new Request("http://router/anthropic/v1/models", { method: "GET" }));
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.data.map((m: any) => m.id)).toEqual(["deepseek-chat", "minimax-m2"]);

    const res1 = await handler(
      new Request("http://router/anthropic/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "client-ignored",
          "accept-encoding": "br, gzip",
        },
        body: JSON.stringify({ model: "MiniMax-m2", max_tokens: 1, messages: [] }),
      }),
    );
    expect(await res1.json()).toEqual({ ok: true, upstream: "minimax" });
    expect(calls.at(-1)?.url).toBe("http://minimax/anthropic/v1/messages");
    expect((calls.at(-1)?.init?.headers as Headers)?.get("x-api-key")).toBe("minimax-token");
    expect((calls.at(-1)?.init?.headers as Headers)?.get("accept-encoding")).toBe("identity");
    expect(JSON.parse(String(calls.at(-1)?.init?.body)).model).toBe("MiniMax-M2");

    const res2 = await handler(
      new Request("http://router/anthropic/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": "client-ignored" },
        body: JSON.stringify({ model: "deepseek-chat", max_tokens: 1, messages: [] }),
      }),
    );
    expect(await res2.json()).toEqual({ ok: true, upstream: "deepseek" });
    expect(calls.at(-1)?.url).toBe("http://deepseek/anthropic/v1/messages");
    expect((calls.at(-1)?.init?.headers as Headers)?.get("x-api-key")).toBe("deepseek-token");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
