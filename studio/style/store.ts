import { z } from "zod";
import { json, now, parseJson, type Db } from "../../server/db/client";
import type { PresetId } from "../types";
import { DEFAULT_MOTION, DEFAULT_VOICE, MOTION_ENTRANCES, MOTION_SPEEDS, MOTION_TRANSITIONS, type Motion, type VoiceSettings } from "./motion";

export { DEFAULT_MOTION, DEFAULT_VOICE, MOTION_ENTRANCES, MOTION_SPEEDS, MOTION_TRANSITIONS, type Motion, type VoiceSettings };

export type ColorRole = "primary" | "accent" | "surface" | "text" | "muted";
export type FontChoice = { builtin: "Inter" | "Poppins" | "Space Grotesk" | "DM Serif Display" | "Source Serif 4" } | { assetId: number };
export const BUILTIN_FONTS = ["Inter", "Poppins", "Space Grotesk", "DM Serif Display", "Source Serif 4"] as const;
export const COLOR_ROLES: ColorRole[] = ["primary", "accent", "surface", "text", "muted"];
export interface BrandKit {
  colors: Record<ColorRole, string>;
  fonts: { heading: FontChoice; body: FontChoice };
  handles: string[];
  logoAssetId: number | null;
  headshotAssetId: number | null;
  ownDomains: string[];
  placement: { logo: "cover-closing" | "all" | "none"; headshot: "cover-closing" | "none"; handle: "cover-closing" | "all" };
  colorsSampled: boolean;
}
export interface StudioSettings { maxWordsPerSlide: number; slideCount: { min: number; max: number }; defaultPresets: PresetId[]; motion: Motion; voice: VoiceSettings }
export interface Rule { id: number; text: string; status: "active" | "replaced" | "deleted"; replacedBy: number | null; projectId: number | null; checkin: number | null; createdAt: number }

export const DEFAULT_KIT: BrandKit = {
  colors: { primary: "#1F4FD8", accent: "#F5C518", surface: "#FFFFFF", text: "#1A1A1A", muted: "#5F6368" },
  fonts: { heading: { builtin: "Space Grotesk" }, body: { builtin: "Inter" } },
  handles: [],
  logoAssetId: null,
  headshotAssetId: null,
  ownDomains: [],
  placement: { logo: "cover-closing", headshot: "cover-closing", handle: "cover-closing" },
  colorsSampled: false,
};
export const DEFAULT_SETTINGS: StudioSettings = { maxWordsPerSlide: 30, slideCount: { min: 5, max: 10 }, defaultPresets: ["carousel-4x5", "carousel-3x4", "shorts-9x16"], motion: DEFAULT_MOTION, voice: DEFAULT_VOICE };

const mergeKit = (base: BrandKit, p: Partial<BrandKit>): BrandKit => ({
  ...base,
  ...p,
  colors: { ...base.colors, ...p.colors },
  fonts: { ...base.fonts, ...p.fonts },
  placement: { ...base.placement, ...p.placement },
});
export type SettingsChange = Omit<Partial<StudioSettings>, "motion" | "voice"> & { motion?: Partial<Motion>; voice?: Partial<VoiceSettings> };
const mergeSettings = (base: StudioSettings, p: SettingsChange): StudioSettings => ({ ...base, ...p, slideCount: { ...base.slideCount, ...p.slideCount }, motion: { ...base.motion, ...p.motion }, voice: { ...base.voice, ...p.voice } });

export function getBrand(db: Db): { kit: BrandKit; settings: StudioSettings } {
  const row = db.prepare("select kit, settings from studio_brand where user_id = 'local'").get() as { kit: string; settings: string } | undefined;
  return {
    kit: mergeKit(DEFAULT_KIT, parseJson<Partial<BrandKit>>(row?.kit, {})),
    settings: mergeSettings(DEFAULT_SETTINGS, parseJson<SettingsChange>(row?.settings, {})),
  };
}

export function saveBrand(db: Db, patch: { kit?: Partial<BrandKit>; settings?: SettingsChange }): { kit: BrandKit; settings: StudioSettings } {
  const cur = getBrand(db);
  const next = { kit: mergeKit(cur.kit, patch.kit ?? {}), settings: mergeSettings(cur.settings, patch.settings ?? {}) };
  db.prepare(
    "insert into studio_brand (user_id, kit, settings) values ('local', ?, ?) on conflict(user_id) do update set kit = excluded.kit, settings = excluded.settings",
  ).run(json(next.kit), json(next.settings));
  return next;
}

const toRule = (r: any): Rule => ({ id: r.id, text: r.text, status: r.status, replacedBy: r.replaced_by, projectId: r.project_id, checkin: r.checkin, createdAt: r.created_at });

export function getRule(db: Db, id: number): Rule | undefined {
  const r = db.prepare("select * from studio_rules where id = ? and user_id = 'local'").get(id);
  return r ? toRule(r) : undefined;
}

export function listRules(db: Db, opts: { includeHistory?: boolean } = {}): Rule[] {
  const sql = `select * from studio_rules where user_id = 'local'${opts.includeHistory ? "" : " and status = 'active'"} order by id`;
  return db.prepare(sql).all().map(toRule);
}

export function addRule(db: Db, text: string, from?: { projectId: number; checkin: number }): Rule {
  const id = Number(
    db.prepare("insert into studio_rules (text, project_id, checkin, created_at) values (?, ?, ?, ?)").run(text, from?.projectId ?? null, from?.checkin ?? null, now()).lastInsertRowid,
  );
  return getRule(db, id)!;
}

export function updateRule(db: Db, id: number, text: string): Rule | undefined {
  db.prepare("update studio_rules set text = ? where id = ? and user_id = 'local'").run(text, id);
  return getRule(db, id);
}

export function deleteRule(db: Db, id: number): void {
  db.prepare("update studio_rules set status = 'deleted' where id = ? and user_id = 'local'").run(id);
}

// Undo of a saved rule: the rule goes away and whatever it replaced comes back.
export function undoRule(db: Db, id: number): Rule[] {
  const restore = db.transaction(() => {
    deleteRule(db, id);
    db.prepare("update studio_rules set status = 'active', replaced_by = null where replaced_by = ? and user_id = 'local'").run(id);
  });
  restore();
  return listRules(db);
}

// One schema for settings patches, shared by the PUT route and the model's extract_rules answer.
export const SettingsPatch = z
  .object({
    maxWordsPerSlide: z.number().int().min(5).max(200),
    slideCount: z.object({ min: z.number().int().min(1).max(30), max: z.number().int().min(1).max(30) }).refine((s) => s.min <= s.max, "slideCount.min must not exceed max"),
    defaultPresets: z.array(z.enum(["carousel-4x5", "carousel-3x4", "shorts-9x16", "square", "landscape"])).min(1),
    motion: z.object({ speed: z.enum(MOTION_SPEEDS), entrance: z.enum(MOTION_ENTRANCES), transition: z.enum(MOTION_TRANSITIONS), emphasis: z.boolean() }).partial().strict(),
    voice: z.object({ voiceId: z.string().trim().min(1).max(64), modelId: z.string().trim().min(1).max(64), enabled: z.boolean() }).partial().strict(),
  })
  .partial()
  .strict();
