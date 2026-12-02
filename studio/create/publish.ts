import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import type { Db } from "../../server/db/client";
import { createDraft, type DraftView } from "../../server/publish/drafts";
import { saveMedia } from "../../server/publish/media";
import type { Project } from "../types";
import { scriptCaption } from "./caption";
import { listPieces } from "./pieces";
import { getDiagrams, getInfographic, getOutputFiles, getSlides, ProjectInputError } from "./projects";

// What each Studio file becomes in a post. PDFs and MP3s aren't taken by the posting sites' composers.
const POSTABLE: Record<string, string> = { png: "image/png", infographic: "image/png", "diagram-slide": "image/png", "diagram-still": "image/png", mp4: "video/mp4", gif: "image/gif" };
const REFUSED: Record<string, string> = {
  pdf: "None of the posting sites take PDFs here. Publish the slides instead.",
  mp3: "A voiceover can't be posted on its own. Publish the MP4, which has it.",
};

/** Copies the picked files into the publish media store, in the order given, and makes an unapproved draft of them. */
export function draftFromOutputs(
  db: Db,
  mediaDir: string,
  project: Project,
  outputIds: number[],
  text: { caption?: string; xCaption?: string } = {},
): DraftView {
  if (!outputIds.length) throw new ProjectInputError("Pick at least one file to publish.");
  const files = getOutputFiles(db, project.id);
  const picked = outputIds.map((id) => {
    const o = files.find((f) => f.id === id);
    if (!o) throw new ProjectInputError(`File ${id} isn't part of this project.`);
    if (!POSTABLE[o.kind]) throw new ProjectInputError(REFUSED[o.kind] ?? `A ${o.kind} file can't be posted.`);
    if (!existsSync(o.path)) throw new ProjectInputError("A picked file is missing from disk. Re-render the project, then try again.");
    return o;
  });
  const media = picked.map((o) => saveMedia(db, mediaDir, readFileSync(o.path), POSTABLE[o.kind], basename(o.path)));
  // The piece these files make up (the first file decides), so the draft starts from its script and can be regenerated.
  const piece = listPieces(db, project).find((p) => p.outputIds.includes(outputIds[0]));
  const script = scriptCaption(project, piece, { slides: getSlides(db, project.id), infographic: getInfographic(db, project.id), diagrams: getDiagrams(db, project.id) });
  const caption = text.caption?.trim() ? text.caption : script.caption;
  const xCaption = text.xCaption?.trim() ? text.xCaption : script.xCaption;
  return createDraft(db, {
    caption,
    siteCaptions: xCaption ? { x: xCaption } : {},
    studio: piece ? { projectId: project.id, key: piece.key } : undefined,
    mediaIds: media.map((m) => m.id),
    targets: [],
  });
}
