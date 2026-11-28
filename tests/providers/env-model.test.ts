import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { envSecrets } from "../../server/config";
import { listModels, seedEnvModel } from "../../server/providers/registry";
import { tempDb } from "../helpers/db";

const secretsWith = (text: string) => {
  const file = join(mkdtempSync(join(tmpdir(), "ah-")), ".env.local");
  writeFileSync(file, text);
  return envSecrets(file);
};

describe("seedEnvModel", () => {
  it("adds the Azure model named in .env.local once", () => {
    const db = tempDb();
    const s = secretsWith('AZURE_OPENAI_API_KEY=k\nAZURE_ENDPOINT="https://r.services.ai.azure.com/openai/v1"\nMODEL="gpt-x"\n');
    seedEnvModel(db, s);
    seedEnvModel(db, s);
    const models = listModels(db);
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ provider: "azure-openai", model: "gpt-x", endpoint: "https://r.services.ai.azure.com/openai/v1", apiVersion: null });
  });
  it("does nothing without an endpoint and model", () => {
    const db = tempDb();
    seedEnvModel(db, secretsWith("AZURE_OPENAI_API_KEY=k\n"));
    expect(listModels(db)).toHaveLength(0);
  });
});
