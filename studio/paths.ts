import { mkdirSync } from "node:fs";
import { join } from "node:path";

export interface StudioPaths { sources: string; assets: string; projects: string }

export function studioPaths(studioDir: string): StudioPaths {
  const paths = { sources: join(studioDir, "sources"), assets: join(studioDir, "assets"), projects: join(studioDir, "projects") };
  for (const dir of Object.values(paths)) mkdirSync(dir, { recursive: true });
  return paths;
}
