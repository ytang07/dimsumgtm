import { createHash } from "node:crypto";
import { parseJson, type Db } from "../../server/db/client";
import type { Config } from "../../server/config";
import type { ProviderFor } from "../../server/providers/registry";
import type { DeriveFn, PlanDiagramsFn, ProduceFn } from "../create/formats";
import type { TtsFn } from "../voice/elevenlabs";
import type { DiagramDeckFn, DiagramStillsFn, DiagramVideoFn, InfographicFn, RenderFn } from "../create/render";
import { studioPaths } from "../paths";
import type { ReadResult, Source, SourceKind } from "../types";
import { parseArxivId, readArxiv } from "./arxiv";
import { readBlog } from "./blog";
import { describeImages } from "./describe";
import { ReadError } from "./errors";
import { readUpload } from "./file";
import { getBrand } from "../style/store";
import { createSource, failSource, getImages, getSource, storeRead } from "./store";

export interface StudioDeps {
  db: Db;
  config: Config;
  providerFor?: ProviderFor;
  readers?: Partial<{ blog: typeof readBlog; arxiv: typeof readArxiv }>;
  render?: RenderFn;
  renderInfographic?: InfographicFn;
  renderDiagramVideo?: DiagramVideoFn;
  renderDiagramStills?: DiagramStillsFn;
  renderDiagramDeck?: DiagramDeckFn;
  derive?: DeriveFn;
  planDiagrams?: PlanDiagramsFn;
  tts?: TtsFn;
  produce?: ProduceFn;
}

export type AddInput = { url: string } | { upload: { bytes: Buffer; mime: string; name: string } };

// Reads in flight, so tests (and refresh) can tell when a source is still being read.
const inflight = new Map<number, Promise<void>>();
export const isReading = (id: number) => inflight.has(id);
export const whenSettled = (id: number): Promise<void> => inflight.get(id) ?? Promise.resolve();

export const ownDomains = (db: Db): string[] => getBrand(db).kit.ownDomains;

const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
function isOwn(db: Db, url: string): boolean {
  let host: string;
  try {
    host = bare(new URL(url).hostname);
  } catch {
    return false;
  }
  return ownDomains(db).some((d) => {
    const dom = bare(d);
    return host === dom || host.endsWith(`.${dom}`);
  });
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function urlTarget(url: string): { kind: SourceKind; origin: string; arxivId: string | null } {
  const arxivId = parseArxivId(url);
  return arxivId ? { kind: "arxiv", origin: `https://arxiv.org/abs/${arxivId}`, arxivId } : { kind: "blog", origin: url, arxivId: null };
}

function providerOrNull(deps: StudioDeps, modelId: number | null) {
  if (modelId == null || !deps.providerFor) return null;
  try {
    return deps.providerFor(modelId);
  } catch {
    return null; // e.g. a missing API key: keep the source, skip descriptions
  }
}

function run(deps: StudioDeps, id: number, read: () => Promise<ReadResult>, mine: boolean, modelId: number | null): void {
  const { db, config } = deps;
  const task = (async () => {
    try {
      storeRead(db, studioPaths(config.studioDir).sources, id, await read(), mine);
    } catch (err) {
      failSource(db, id, err instanceof ReadError ? err.message : `Couldn't read this source: ${(err as Error).message}`);
      return;
    }
    const provider = providerOrNull(deps, modelId);
    if (!provider) return;
    try {
      const images = getImages(db, [id]);
      if (!images.length) return;
      const found = await describeImages(provider, images, getSource(db, id)?.title ?? "");
      const upd = db.prepare("update studio_images set description = ?, slide_worthy = ? where id = ?");
      db.transaction(() => found.forEach((d, imageId) => upd.run(d.description, d.slideWorthy ? 1 : 0, imageId)))();
    } catch (err) {
      // Descriptions are optional; the source is already ready without them.
      console.warn(`Couldn't describe images for source ${id}: ${(err as Error).message}`);
    }
  })().finally(() => inflight.delete(id));
  inflight.set(id, task);
}

const urlReader = (deps: StudioDeps, url: string) => {
  const t = urlTarget(url);
  return () => (t.arxivId ? (deps.readers?.arxiv ?? readArxiv)(t.arxivId) : (deps.readers?.blog ?? readBlog)(url));
};

export function addSource(deps: StudioDeps, input: AddInput, modelId: number | null): { source: Source; existed: boolean } {
  if ("upload" in input) {
    const { bytes, mime, name } = input.upload;
    const created = createSource(deps.db, "file", `file:${sha256(bytes)}`);
    // A PDF is most often someone else's paper; notes and images are usually Yujian's own.
    if (!created.existed) run(deps, created.source.id, () => readUpload(bytes, mime, name), mime !== "application/pdf", modelId);
    return created;
  }
  const t = urlTarget(input.url);
  const created = createSource(deps.db, t.kind, t.origin);
  if (!created.existed) run(deps, created.source.id, urlReader(deps, input.url), isOwn(deps.db, input.url), modelId);
  return created;
}

// Uploaded bytes aren't kept, so only link sources can be read again.
export function refreshSource(deps: StudioDeps, id: number, modelId: number | null): Source {
  const source = getSource(deps.db, id);
  if (!source) throw new ReadError("No such source");
  if (source.kind === "file") throw new ReadError("Uploaded files can't be refreshed. Delete it and upload the file again.");
  deps.db.prepare("update studio_sources set status = 'reading', error = null where id = ?").run(id);
  run(deps, id, urlReader(deps, source.origin), source.mine, modelId);
  return getSource(deps.db, id)!;
}
