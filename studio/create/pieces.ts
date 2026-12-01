import { closeSync, openSync, readSync } from "node:fs";
import type { Db } from "../../server/db/client";
import type { PresetId, Project } from "../types";
import { PRESETS } from "./presets";
import { getOutputFiles, type OutputFile } from "./projects";

// One thing that can become a post: a carousel or slide set (several images), an infographic, a video or a GIF.
export type PieceKind = "carousel" | "infographic" | "video" | "gif" | "slides";
export interface Platform { name: string; inPublish: boolean }
export interface StudioPiece {
  key: string;
  kind: PieceKind;
  label: string;
  diagramN: number | null;
  preset: PresetId;
  width: number;
  height: number;
  ratio: string;
  platforms: Platform[];
  outputIds: number[];
}

const PUBLISH_SITES = ["Instagram", "LinkedIn", "X"];
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
export const ratioOf = (w: number, h: number) => `${w / gcd(w, h)}:${h / gcd(w, h)}`;

// The sites a Studio size was made for, from its label ("4:5 · Instagram, LinkedIn"). GIFs can't go to Instagram, and are also for X.
export function platformsFor(preset: PresetId, kind: PieceKind): Platform[] {
  const named = (PRESETS[preset]?.label.split(" · ")[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (kind === "gif" && !named.includes("X")) named.push("X");
  return named.map((name) => ({ name, inPublish: PUBLISH_SITES.includes(name) && !(kind === "gif" && name === "Instagram") }));
}

// GIF and PNG files say their own size in the header; videos and slides are rendered at the preset's size.
export function imageSize(path: string): { width: number; height: number } | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const b = Buffer.alloc(24);
    readSync(fd, b, 0, 24, 0);
    if (b.toString("ascii", 0, 3) === "GIF") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const bySlide = (a: OutputFile, b: OutputFile) => (a.slideN ?? 0) - (b.slideN ?? 0);

/** The project's postable pieces, carousel first, then the infographic, then each diagram's videos, GIF and slides. */
export function listPieces(db: Db, project: Project): StudioPiece[] {
  const files = getOutputFiles(db, project.id);
  const pieces: StudioPiece[] = [];
  const add = (kind: PieceKind, label: string, diagramN: number | null, preset: PresetId, outs: OutputFile[], keyPart: string) => {
    if (!outs.length || !PRESETS[preset]) return;
    const own = kind === "gif" || kind === "infographic" ? imageSize(outs[0].path) : null;
    const width = own?.width ?? PRESETS[preset].width;
    const height = own?.height ?? PRESETS[preset].height;
    pieces.push({ key: `${project.id}:${keyPart}`, kind, label, diagramN, preset, width, height, ratio: ratioOf(width, height), platforms: platformsFor(preset, kind), outputIds: outs.map((o) => o.id) });
  };
  const presets = [...new Set(files.map((o) => o.preset))].sort((a, b) => project.presets.indexOf(a) - project.presets.indexOf(b));

  for (const p of presets) add("carousel", "Carousel", null, p, files.filter((o) => o.kind === "png" && o.preset === p).sort(bySlide), `carousel:${p}`);
  for (const p of presets) for (const o of files.filter((f) => f.kind === "infographic" && f.preset === p)) add("infographic", "Infographic", null, p, [o], `infographic:${o.id}`);
  const diagrams = [...new Set(files.filter((o) => o.diagramN != null).map((o) => o.diagramN!))].sort((a, b) => a - b);
  for (const n of diagrams) {
    const mine = files.filter((o) => o.diagramN === n);
    for (const p of presets) for (const o of mine.filter((f) => f.kind === "mp4" && f.preset === p)) add("video", `Diagram ${n} video`, n, p, [o], `video:${o.id}`);
    for (const o of mine.filter((f) => f.kind === "gif")) add("gif", `Diagram ${n} GIF`, n, o.preset, [o], `gif:${o.id}`);
    for (const p of presets) add("slides", `Diagram ${n} slides`, n, p, mine.filter((f) => f.kind === "diagram-slide" && f.preset === p).sort(bySlide), `slides:${n}:${p}`);
  }
  // Videos made before diagrams were numbered.
  for (const o of files.filter((f) => f.kind === "mp4" && f.diagramN == null)) add("video", "Video", null, o.preset, [o], `video:${o.id}`);
  return pieces;
}
