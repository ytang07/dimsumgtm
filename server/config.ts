import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "dotenv";
import { z } from "zod";

export interface Config {
  home: string;
  dbPath: string;
  profileDir: string;
  artifactsDir: string;
  mediaDir: string;
  studioDir: string;
  port: number;
  host: "127.0.0.1";
  envFile: string;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  opts: { createDirs?: boolean } = {},
): Config {
  const home = env.AGENT_HUB_HOME ?? join(homedir(), ".agent-hub");
  const config: Config = {
    home,
    dbPath: join(home, "data.db"),
    profileDir: join(home, "chrome-profile"),
    artifactsDir: join(home, "artifacts"),
    mediaDir: join(home, "media"),
    studioDir: join(home, "studio"),
    port: Number(env.PORT ?? 4317),
    host: "127.0.0.1",
    envFile: env.AGENT_HUB_ENV_FILE ?? join(process.cwd(), ".env.local"),
  };
  if (opts.createDirs !== false) {
    for (const dir of [config.home, config.profileDir, config.artifactsDir, config.mediaDir, config.studioDir]) {
      mkdirSync(dir, { recursive: true });
    }
  }
  return config;
}

export type SecretName = "ANTHROPIC_API_KEY" | "AZURE_OPENAI_API_KEY" | "AZURE_ENDPOINT" | "MODEL";

export interface Secrets {
  get(name: SecretName): string | undefined;
}

// Re-reads the file on each call so a key added while the app runs is picked up.
export function envSecrets(envFilePath: string): Secrets {
  return {
    get(name) {
      try {
        const value = parse(readFileSync(envFilePath))[name];
        return value ? value : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

export const SettingsSchema = z.object({
  backfillDays: z.number().int().min(7).max(365),
  refreshDays: z.number().int().min(1).max(365),
  weeklyCollect: z.object({
    enabled: z.boolean(),
    weekday: z.number().int().min(0).max(6),
    hour: z.number().int().min(0).max(23),
  }),
});

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  backfillDays: 90,
  refreshDays: 30,
  weeklyCollect: { enabled: false, weekday: 1, hour: 9 },
};
