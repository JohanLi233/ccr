export type ProviderConfig = {
  baseUrl: string;
  authToken: string;
  models: ModelMapping[];
};

export type ModelMapping = {
  id: string;
  upstreamModel: string;
};

export type CcrConfig = {
  listen: {
    host: string;
    port: number;
    basePath: string;
  };
  providers: Record<string, ProviderConfig>;
  defaultModel?: string;
};

type LoadedConfig = {
  config: CcrConfig;
  modelToProvider: Map<string, string>;
  modelToUpstreamModel: Map<string, string>;
  modelLowerToModel: Map<string, string>;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function normalizeBasePath(basePath: string): string {
  if (!basePath) return "";
  const trimmed = basePath.trim();
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed.replace(/\/+$/, "") : `/${trimmed.replace(/\/+$/, "")}`;
}

async function readJsonFile(path: string): Promise<unknown> {
  const text = await Bun.file(path).text();
  return JSON.parse(text);
}

async function fileExists(path: string): Promise<boolean> {
  return Bun.file(path).exists();
}

function resolveDefaultConfigPaths(): string[] {
  const home = Bun.env.HOME;
  const paths: string[] = [];
  paths.push(`${process.cwd()}/ccr.config.json`);
  if (home) {
    paths.push(`${home}/.config/ccr/config.json`);
    paths.push(`${home}/.ccr/config.json`);
  }
  return paths;
}

function validateAndBuild(raw: unknown): LoadedConfig {
  assert(raw && typeof raw === "object", "Invalid config: expected JSON object");
  const obj = raw as Record<string, unknown>;

  const listenRaw = obj.listen as Record<string, unknown> | undefined;
  const providersRaw = obj.providers as Record<string, unknown> | undefined;

  assert(listenRaw && typeof listenRaw === "object", "Invalid config: missing listen");
  assert(providersRaw && typeof providersRaw === "object", "Invalid config: missing providers");

  const host = listenRaw.host;
  const port = listenRaw.port;
  const basePath = listenRaw.basePath;

  assert(isNonEmptyString(host), "Invalid config.listen.host");
  assert(typeof port === "number" && Number.isFinite(port) && port > 0, "Invalid config.listen.port");
  assert(typeof basePath === "string", "Invalid config.listen.basePath");

  const providers: Record<string, ProviderConfig> = {};
  const modelToProvider = new Map<string, string>();
  const modelToUpstreamModel = new Map<string, string>();
  const modelLowerToModel = new Map<string, string>();
  const aliasEntries: Array<{ alias: string; providerName: string; upstreamModel: string; canonicalId: string }> = [];

  for (const [name, value] of Object.entries(providersRaw)) {
    assert(isNonEmptyString(name), "Invalid providers key");
    assert(value && typeof value === "object", `Invalid providers.${name}`);
    const provider = value as Record<string, unknown>;

    const baseUrl = provider.baseUrl;
    const authToken = provider.authToken;
    const models = provider.models;

    assert(isNonEmptyString(baseUrl), `Invalid providers.${name}.baseUrl`);
    assert(isNonEmptyString(authToken), `Invalid providers.${name}.authToken`);
    assert(Array.isArray(models) && models.length > 0, `Invalid providers.${name}.models`);

    const mappings: ModelMapping[] = [];
    for (const entry of models) {
      if (isNonEmptyString(entry)) {
        const id = entry.trim();
        mappings.push({ id, upstreamModel: id });
        continue;
      }

      assert(entry && typeof entry === "object", `Invalid providers.${name}.models entry`);
      const e = entry as Record<string, unknown>;
      const id = e.id;
      const upstreamModel = e.upstreamModel ?? e.upstream;
      const aliases = e.aliases;

      assert(isNonEmptyString(id), `Invalid providers.${name}.models[].id`);
      assert(
        upstreamModel === undefined || isNonEmptyString(upstreamModel),
        `Invalid providers.${name}.models[].upstreamModel`,
      );

      const normalizedId = String(id).trim();
      const normalizedUpstream = String(upstreamModel ?? id).trim();
      mappings.push({ id: normalizedId, upstreamModel: normalizedUpstream });

      if (Array.isArray(aliases)) {
        for (const a of aliases) {
          assert(isNonEmptyString(a), `Invalid providers.${name}.models[].aliases[]`);
          const alias = a.trim();
          aliasEntries.push({
            alias,
            providerName: name,
            upstreamModel: normalizedUpstream,
            canonicalId: normalizedId,
          });
        }
      }
    }

    providers[name] = {
      baseUrl: String(baseUrl).replace(/\/+$/, ""),
      authToken: String(authToken),
      models: mappings,
    };
  }

  const defaultModel = obj.defaultModel;
  assert(defaultModel === undefined || isNonEmptyString(defaultModel), "Invalid config.defaultModel");

  for (const [providerName, provider] of Object.entries(providers)) {
    for (const mapping of provider.models) {
      const model = mapping.id;
      assert(!modelToProvider.has(model), `Duplicate model mapping: ${model}`);
      modelToProvider.set(model, providerName);
      modelToUpstreamModel.set(model, mapping.upstreamModel);

      const lower = model.toLowerCase();
      if (!modelLowerToModel.has(lower)) {
        modelLowerToModel.set(lower, model);
      }
    }
  }

  for (const { alias, providerName, upstreamModel, canonicalId } of aliasEntries) {
    assert(!modelToProvider.has(alias), `Duplicate model mapping: ${alias}`);
    modelToProvider.set(alias, providerName);
    modelToUpstreamModel.set(alias, upstreamModel);
    const lower = alias.toLowerCase();
    if (!modelLowerToModel.has(lower)) {
      modelLowerToModel.set(lower, canonicalId);
    }
  }

  const normalizedBasePath = normalizeBasePath(String(basePath));
  const config: CcrConfig = {
    listen: { host: String(host), port: Number(port), basePath: normalizedBasePath },
    providers,
    defaultModel: defaultModel ? String(defaultModel).trim() : undefined,
  };

  if (config.defaultModel) {
    assert(modelToProvider.has(config.defaultModel), `defaultModel not found in providers: ${config.defaultModel}`);
  }

  return { config, modelToProvider, modelToUpstreamModel, modelLowerToModel };
}

export async function loadConfig(): Promise<CcrConfig & {
  _modelToProvider: Map<string, string>;
  _modelToUpstreamModel: Map<string, string>;
  _modelLowerToModel: Map<string, string>;
}> {
  const explicit = Bun.env.CCR_CONFIG_PATH;
  const candidates = explicit ? [explicit] : resolveDefaultConfigPaths();

  let found: string | undefined;
  for (const path of candidates) {
    if (await fileExists(path)) {
      found = path;
      break;
    }
  }

  assert(
    found,
    `Config not found. Create ccr.config.json or set CCR_CONFIG_PATH.\nTried:\n${candidates.map((p) => `- ${p}`).join("\n")}`,
  );

  const loaded = validateAndBuild(await readJsonFile(found));
  return Object.assign(loaded.config, {
    _modelToProvider: loaded.modelToProvider,
    _modelToUpstreamModel: loaded.modelToUpstreamModel,
    _modelLowerToModel: loaded.modelLowerToModel,
  });
}
