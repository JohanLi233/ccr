import type { CcrConfig, ProviderConfig } from "./config";

type Loaded = CcrConfig & {
  _modelToProvider: Map<string, string>;
  _modelToUpstreamModel: Map<string, string>;
  _modelLowerToModel: Map<string, string>;
};

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(init?.headers ?? {}),
    },
  });
}

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const p = path.startsWith("/") ? path : `/${path}`;
  return `${base}${p}`;
}

function sanitizeHeadersForUpstream(headers: Headers, provider: ProviderConfig): Headers {
  const out = new Headers(headers);
  out.delete("host");
  out.delete("content-length");
  out.delete("authorization");
  out.delete("x-api-key");
  out.delete("accept-encoding");
  out.set("x-api-key", provider.authToken);
  out.set("accept-encoding", "identity");
  if (!out.has("anthropic-version")) out.set("anthropic-version", "2023-06-01");
  return out;
}

function parseModelFromJsonBody(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text);
    const model = (parsed as any)?.model;
    return typeof model === "string" && model.trim() ? model.trim() : undefined;
  } catch {
    return undefined;
  }
}

function listModels(config: Loaded): Array<{ id: string; type: "model"; display_name: string }> {
  const models: Array<{ id: string; type: "model"; display_name: string }> = [];
  for (const provider of Object.values(config.providers)) {
    for (const mapping of provider.models) {
      models.push({ id: mapping.id, type: "model", display_name: mapping.id });
    }
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

export function startRouter(config: Loaded) {
  return Bun.serve({
    hostname: config.listen.host,
    port: config.listen.port,
    fetch: createRouterHandler(config),
  });
}

export function createRouterHandler(config: Loaded) {
  const timeoutMs = Number(Bun.env.API_TIMEOUT_MS ?? "600000");

  return async (req: Request) => {
    const url = new URL(req.url);
    const basePath = config.listen.basePath;
    const hasBasePath = basePath && url.pathname.startsWith(basePath + "/");
    const strippedPath = hasBasePath ? url.pathname.slice(basePath.length) : url.pathname;

    if (strippedPath === "/health") return json({ ok: true });

    if (strippedPath === "/v1/models" && req.method === "GET") {
      const data = listModels(config);
      return json({
        data,
        has_more: false,
        first_id: data[0]?.id ?? null,
        last_id: data.at(-1)?.id ?? null,
        type: "list",
      });
    }

    const modelMatch = strippedPath.match(/^\/v1\/models\/([^/]+)$/);
    if (modelMatch && req.method === "GET") {
      const id = decodeURIComponent(modelMatch[1] ?? "");
      if (!config._modelToProvider.has(id)) {
        return json({ error: { type: "not_found", message: `Unknown model: ${id}` } }, { status: 404 });
      }
      return json({ id, type: "model", display_name: id });
    }

    const method = req.method;
    const bodyText = method === "GET" || method === "HEAD" ? undefined : await req.text();
    const requestedModelRaw = bodyText ? parseModelFromJsonBody(bodyText) : undefined;
    const requestedOrDefault = requestedModelRaw ?? config.defaultModel;
    if (!requestedOrDefault) {
      return json(
        {
          error: {
            type: "invalid_request_error",
            message: `Missing model in request and no defaultModel configured`,
          },
        },
        { status: 400 },
      );
    }

    const resolvedModel =
      config._modelToProvider.get(requestedOrDefault) !== undefined
        ? requestedOrDefault
        : config._modelLowerToModel.get(requestedOrDefault.toLowerCase());

    if (!resolvedModel) {
      return json(
        {
          error: {
            type: "invalid_request_error",
            message: `Unknown model: ${requestedOrDefault}. Available: ${Array.from(config._modelToProvider.keys()).join(", ")}`,
          },
        },
        { status: 400 },
      );
    }

    const providerName = config._modelToProvider.get(resolvedModel);
    if (!providerName) {
      return json(
        {
          error: {
            type: "invalid_request_error",
            message: `Unknown model: ${resolvedModel}. Available: ${Array.from(config._modelToProvider.keys()).join(", ")}`,
          },
        },
        { status: 400 },
      );
    }

    const provider = config.providers[providerName];
    if (!provider) {
      return json({ error: { type: "internal_error", message: `Provider missing: ${providerName}` } }, { status: 500 });
    }

    const upstreamUrl = joinUrl(provider.baseUrl, strippedPath + url.search);
    const upstreamHeaders = sanitizeHeadersForUpstream(req.headers, provider);
    const upstreamModel = config._modelToUpstreamModel.get(resolvedModel) ?? resolvedModel;

    let upstreamBody = bodyText;
    if (upstreamBody !== undefined) {
      try {
        const parsed = JSON.parse(upstreamBody);
        if (parsed && typeof parsed === "object") {
          (parsed as any).model = upstreamModel;
          upstreamBody = JSON.stringify(parsed);
        }
      } catch {
        // ignore non-JSON bodies
      }
    }

    const upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      body: upstreamBody,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "manual",
    });

    const resHeaders = new Headers(upstreamRes.headers);
    resHeaders.delete("content-length");
    resHeaders.delete("content-encoding");
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: resHeaders,
    });
  };
}
