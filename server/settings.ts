import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from "./config";
import type { Db } from "./db/client";
import { parseJson } from "./db/client";

export function getSettings(db: Db): Settings {
  const row = db.prepare("select value from settings where key = 'app' and user_id = 'local'").get() as { value: string } | undefined;
  const parsed = SettingsSchema.safeParse(parseJson(row?.value, null));
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export function saveSettings(db: Db, s: Settings) {
  db.prepare("insert into settings (key, value) values ('app', ?) on conflict (key) do update set value = excluded.value").run(JSON.stringify(s));
}
