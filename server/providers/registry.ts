import { z } from "zod";
import type { Secrets, SecretName } from "../config";
import type { Db } from "../db/client";
import { parseJson } from "../db/client";
import { createAnthropicProvider } from "./anthropic";
import { azureClientKind, createAzureProvider } from "./azure-openai";
import type { ModelProvider } from "./types";

export const ModelInput = z
  .object({
    name: z.string().min(1),
    provider: z.enum(["anthropic", "azure-openai"]),
    model: z.string().min(1),
    endpoint: z.string().url().optional(),
    apiVersion: z.string().optional(),
    caps: z.object({ tools: z.boolean(), vision: z.boolean(), computerUse: z.boolean() }).optional(),
    inputPricePerMTok: z.number().nonnegative().optional(),
    outputPricePerMTok: z.number().nonnegative().optional(),
  })
  .refine((m) => m.provider !== "azure-openai" || !!m.endpoint, { message: "Azure OpenAI needs an endpoint", path: ["endpoint"] });

export interface ModelRow {
  id: number;
  name: string;
  provider: "anthropic" | "azure-openai";
  model: string;
  endpoint: string | null;
  apiVersion: string | null;
  caps: { tools: boolean; vision: boolean; computerUse: boolean };
  inputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
}

export const DEFAULT_AZURE_API_VERSION = "2025-04-01-preview";

export const keyNameFor = (provider: ModelRow["provider"]): SecretName =>
  provider === "anthropic" ? "ANTHROPIC_API_KEY" : "AZURE_OPENAI_API_KEY";

export class MissingKeyError extends Error {
  constructor(public keyName: SecretName) {
    super(`${keyName} is not set in .env.local`);
  }
}

export function listModels(db: Db): ModelRow[] {
  return (db.prepare("select * from models where user_id = 'local' order by id").all() as any[]).map(rowToModel);
}

export function getModel(db: Db, id: number): ModelRow | undefined {
  const r = db.prepare("select * from models where id = ? and user_id = 'local'").get(id);
  return r ? rowToModel(r) : undefined;
}

function rowToModel(r: any): ModelRow {
  return {
    id: r.id,
    name: r.name,
    provider: r.provider,
    model: r.model,
    endpoint: r.endpoint,
    apiVersion: r.api_version,
    caps: parseJson(r.caps, { tools: true, vision: true, computerUse: false }),
    inputPricePerMTok: r.input_price_per_mtok,
    outputPricePerMTok: r.output_price_per_mtok,
  };
}

export function createModel(db: Db, input: z.infer<typeof ModelInput>): ModelRow {
  const res = db
    .prepare(
      `insert into models (name, provider, model, endpoint, api_version, caps, input_price_per_mtok, output_price_per_mtok)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name,
      input.provider,
      input.model,
      input.endpoint ?? null,
      input.provider === "azure-openai" && azureClientKind(input.endpoint!) === "dated" ? (input.apiVersion || DEFAULT_AZURE_API_VERSION) : null,
      JSON.stringify(input.caps ?? { tools: true, vision: true, computerUse: false }),
      input.inputPricePerMTok ?? null,
      input.outputPricePerMTok ?? null,
    );
  return getModel(db, Number(res.lastInsertRowid))!;
}

export type ProviderFor = (modelId: number) => ModelProvider;

export function makeProviderFor(db: Db, secrets: Secrets): ProviderFor {
  return (modelId) => {
    const m = getModel(db, modelId);
    if (!m) throw new Error(`Model ${modelId} not found`);
    const keyName = keyNameFor(m.provider);
    const apiKey = secrets.get(keyName);
    if (!apiKey) throw new MissingKeyError(keyName);
    return m.provider === "anthropic"
      ? createAnthropicProvider({ apiKey, model: m.model })
      : createAzureProvider({ apiKey, endpoint: m.endpoint!, apiVersion: m.apiVersion ?? undefined, deployment: m.model });
  };
}

// AZURE_ENDPOINT + MODEL in .env.local describe a deployment; add it once so it's ready to use.
export function seedEnvModel(db: Db, secrets: Secrets): void {
  const endpoint = secrets.get("AZURE_ENDPOINT");
  const model = secrets.get("MODEL");
  if (!endpoint || !model) return;
  const exists = listModels(db).some((m) => m.provider === "azure-openai" && m.model === model && m.endpoint === endpoint);
  if (!exists) createModel(db, { name: `Azure ${model}`, provider: "azure-openai", model, endpoint });
}

export function costOf(m: ModelRow | undefined, usage: { inputTokens: number; outputTokens: number }): number | null {
  if (!m || m.inputPricePerMTok == null || m.outputPricePerMTok == null) return null;
  return (usage.inputTokens * m.inputPricePerMTok + usage.outputTokens * m.outputPricePerMTok) / 1_000_000;
}
