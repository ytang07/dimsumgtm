export class ApiError extends Error {
  constructor(message: string, public status: number, public body: any) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(data?.error ?? `${method} ${url} failed (${res.status})`, res.status, data);
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body: unknown = {}) => request<T>("POST", url, body),
  put: <T>(url: string, body: unknown) => request<T>("PUT", url, body),
  patch: <T>(url: string, body: unknown) => request<T>("PATCH", url, body),
  del: <T>(url: string) => request<T>("DELETE", url),
};

export interface Model {
  id: number;
  name: string;
  provider: "anthropic" | "azure-openai";
  model: string;
  endpoint: string | null;
  apiVersion: string | null;
  hasKey: boolean;
  caps: { tools: boolean; vision: boolean; computerUse: boolean };
  inputPricePerMTok: number | null;
  outputPricePerMTok: number | null;
}

export interface Account {
  id: number;
  platform: string;
  externalId: string;
  handle: string;
  kind: "personal" | "company_page" | "creator";
  included: boolean;
  loginId: number | null;
  // Its login is signed in.
  signedIn: boolean;
}

export interface LoginInfo {
  id: number;
  label: string;
  status: "signed_in" | "signed_out" | "unknown";
  checkedAt: number | null;
  accountIds: number[];
}

export interface ConnectorInfo {
  id: string;
  name: string;
  kind: "site" | "tool";
  modes: string[];
  mode: string;
  enabled: boolean;
  status: "signed_in" | "signed_out" | "unknown";
  checkedAt: number | null;
  logins: LoginInfo[];
  accounts: Account[];
}

export interface Run {
  id: number;
  job: "collect" | "report";
  status: string;
  startedAt: number;
  finishedAt: number | null;
  usage: { inputTokens: number; outputTokens: number; cost: number | null } | null;
  params: any;
  error: string | null;
  workers?: string[];
}

export interface Step {
  id: number;
  workerId: number;
  n: number;
  kind: "model" | "tool_call" | "tool_result" | "refusal" | "log";
  payload: any;
  screenshotUrl: string | null;
  at: number;
}

export interface Worker {
  id: number;
  label: string;
  status: string;
  error: string | null;
  steps: Step[];
}

export interface Overview {
  accounts: number;
  posts: number;
  reports: number;
  suggestedTopics: number;
  untagged: number;
  lastCollectedAt: number | null;
  runningCollect: number | null;
}

export interface Report {
  id: number;
  runId: number;
  request: string;
  audience: "me" | "partner";
  markdown: string;
  warnings: string[] | null;
  createdAt: number;
  preview?: string;
}

export interface Topic {
  id: number;
  name: string;
  status: "active" | "suggested" | "rejected";
}

export interface SavedRequest {
  id: number;
  name: string;
  request: string;
  audience: "me" | "partner";
}

export interface Settings {
  backfillDays: number;
  refreshDays: number;
  weeklyCollect: { enabled: boolean; weekday: number; hour: number };
}

export const when = (t: number | null | undefined) =>
  t ? new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never";

export const PLATFORM_NAMES: Record<string, string> = { instagram: "Instagram", tiktok: "TikTok", rednote: "Rednote", linkedin: "LinkedIn", x: "X" };

export type TargetStatus = "pending" | "scheduled" | "posting" | "posted" | "failed" | "missed" | "unsure" | "canceled";
export type PostSite = "x" | "linkedin" | "instagram";

export interface MediaItem {
  id: number;
  kind: "image" | "video" | "pdf";
  mime: string;
  bytes: number;
  name: string | null;
}

export interface Target {
  id: number;
  draftId: number;
  accountId: number;
  platform: PostSite;
  handle: string;
  accountKind: string;
  scheduledAt: number;
  captionOverride: string | null;
  caption: string;
  status: TargetStatus;
  postUrl: string | null;
  error: string | null;
  screenshotBefore: string | null;
  screenshotAfter: string | null;
}

export interface Draft {
  id: number;
  status: "draft" | "approved" | "canceled";
  caption: string;
  title: string | null;
  siteCaptions: Partial<Record<PostSite, string>>;
  studio: { projectId: number; key: string } | null;
  media: MediaItem[];
  targets: Target[];
  approvedAt: number | null;
  updatedAt: number;
  problems?: { targetId: number; problems: string[] }[];
}

export const POST_SITE_NAMES: Record<PostSite, string> = { x: "X", linkedin: "LinkedIn", instagram: "Instagram" };

export async function uploadMedia(file: File): Promise<MediaItem> {
  const res = await fetch("/api/media", { method: "POST", headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) }, body: file });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? `Upload failed (${res.status})`, res.status, data);
  return data;
}

// Browsers often leave these blank or send an old-style type; the server also checks the name.
const MIME_BY_EXT: Record<string, string> = { md: "text/markdown", markdown: "text/markdown", txt: "text/plain", ttf: "font/ttf", otf: "font/otf", woff2: "font/woff2" };
const UPLOAD_MIMES = ["application/pdf", "text/markdown", "text/plain", "image/png", "image/jpeg", "image/webp", "image/svg+xml", "font/ttf", "font/otf", "font/woff2"];

export function uploadType(file: { name: string; type: string }): string {
  if (UPLOAD_MIMES.includes(file.type)) return file.type;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase();
  return (ext && MIME_BY_EXT[ext]) || file.type || "application/octet-stream";
}

// Raw-body upload, like media: the file is the body, its name travels in a header.
export async function uploadFile<T>(url: string, file: File): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": uploadType(file), "x-file-name": encodeURIComponent(file.name) }, body: file });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? `Upload failed (${res.status})`, res.status, data);
  return data as T;
}

// Studio: mirrors studio/types.ts and studio/style/store.ts.
export type SourceKind = "blog" | "arxiv" | "file";
export type SourceStatus = "reading" | "ready" | "failed";
export interface Source {
  id: number;
  kind: SourceKind;
  origin: string;
  title: string;
  authors: string[];
  publishedAt: number | null;
  mine: boolean;
  status: SourceStatus;
  error: string | null;
  addedAt: number;
  readAt: number | null;
}
export interface Passage { id: number; sourceId: number; n: number; section: string | null; text: string }
export interface SourceImage { id: number; sourceId: number; n: number; width: number; height: number; caption: string | null; description: string | null; slideWorthy: boolean }
export interface SourceDetail extends Source { passages: Passage[]; images: SourceImage[] }

export type PresetId = "carousel-4x5" | "carousel-3x4" | "shorts-9x16" | "square" | "landscape";
export type Format = "carousel" | "infographic" | "diagram";
export const FORMAT_LABELS: Record<Format, string> = { carousel: "Carousel", infographic: "Infographic", diagram: "Animated diagram" };
export type ColorRole = "primary" | "accent" | "surface" | "text" | "muted";
export const COLOR_ROLES: ColorRole[] = ["primary", "accent", "surface", "text", "muted"];
export const BUILTIN_FONTS = ["Inter", "Poppins", "Space Grotesk", "DM Serif Display", "Source Serif 4"] as const;
export type FontChoice = { builtin: (typeof BUILTIN_FONTS)[number] } | { assetId: number };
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
export interface Motion { speed: "slow" | "normal" | "fast"; entrance: "fade" | "rise" | "none"; transition: "fade" | "slide" | "none"; emphasis: boolean }
export interface VoiceSettings { voiceId: string; modelId: string; enabled: boolean }
export interface StudioSettings { maxWordsPerSlide: number; slideCount: { min: number; max: number }; defaultPresets: PresetId[]; motion: Motion; voice: VoiceSettings }
export interface Rule { id: number; text: string; status: "active" | "replaced" | "deleted"; replacedBy: number | null; projectId: number | null; checkin: number | null; createdAt: number }
export interface AssetMeta { id: number; mime: string; name: string | null }
export interface StyleSnapshot {
  kit: BrandKit;
  settings: StudioSettings;
  rules: Rule[];
  assets: { logo?: AssetMeta; headshot?: AssetMeta; fonts: AssetMeta[] };
}

// Studio projects: mirrors studio/types.ts and studio/create/projects.ts.
export const PRESET_LABELS: Record<PresetId, string> = {
  "carousel-4x5": "4:5 · Instagram, LinkedIn",
  "carousel-3x4": "3:4 · RedNote",
  "shorts-9x16": "9:16 · YouTube Shorts",
  square: "Square",
  landscape: "Landscape",
};
// Mirrors studio/create/presets.ts.
export const PRESET_FORMATS: Record<PresetId, Format[]> = {
  "carousel-4x5": ["carousel", "infographic", "diagram"],
  "carousel-3x4": ["carousel", "infographic", "diagram"],
  "shorts-9x16": ["diagram"],
  square: ["carousel"],
  landscape: ["carousel"],
};
export const PRESET_IDS = Object.keys(PRESET_LABELS) as PresetId[];
export type LayoutId = "cover" | "point" | "list" | "grid" | "stat" | "quote" | "figure" | "comparison" | "closing";
export type ClaimStatus = "traced" | "flagged" | "kept";
export interface Claim { text: string; kind: "fact" | "comparison" | "quote"; passageIds: number[]; status: ClaimStatus; reason: string | null; keptAt: number | null }
export interface Slide { n: number; layout: LayoutId; slots: Record<string, unknown>; figureImageId: number | null; take: string | null; claims: Claim[]; issues: string[]; changedInReview: boolean }
export type ProjectState = "reading" | "angles" | "scripting" | "script" | "rendering" | "carousel" | "deriving" | "producing" | "review" | "done" | "failed";
export interface Angle { hook: string; audience: string; argument: string; slideCount: number }
export interface Project {
  id: number;
  title: string;
  modelId: number;
  presets: PresetId[];
  sourceIds: number[];
  state: ProjectState;
  failedFrom: ProjectState | null;
  error: string | null;
  progress: string | null;
  angles: Angle[];
  contextNote: string | null;
  chosenAngle: Angle | null;
  usage: { inputTokens: number; outputTokens: number };
  formats: Record<Format, boolean>;
  pauseAfterCarousel: boolean;
  derivedStale: boolean;
  diagramNote: string | null;
  notePending: boolean;
  voiceChars: number;
  createdAt: number;
  updatedAt: number;
}
export interface Output { id: number; preset: PresetId; kind: "png" | "pdf" | "preview" | "mp4" | "gif" | "infographic" | "diagram-still" | "diagram-slide" | "mp3"; format: Format | "slides" | null; slideN: number | null; diagramN: number | null; note: string | null; createdAt: number }
export interface InfoPoint { label: string; text: string; claims: Claim[] }
export interface Infographic { title: string; subtitle: string | null; points: InfoPoint[]; stat: { value: string; label: string; claims: Claim[] } | null; take: string | null; credits: string | null; issues: string[] }
export interface DiagramNode { id: string; label: string; kind: string; group: string | null; passageIds: number[] }
export interface DiagramStep { nodeIds: string[]; edgeIds: number[]; caption: string; claim: Claim }
export interface Diagram { n: number; title: string; sourceImageId: number | null; nodes: DiagramNode[]; edges: { from: string; to: string; label: string | null }[]; groups: { id: string; label: string }[]; steps: DiagramStep[]; hook: string; answer: string; answerClaim: Claim; placeAfter: number | null; narration: { intro: string; steps: string[]; outro: string; edited: boolean[]; notes: string[] }; voice: { voiceId: string; modelId: string; segments: { text: string; file: string; seconds: number }[] } | null; issues: string[] }
export interface ProjectDetail extends Project { busy: boolean; slides: Slide[]; outputs: Output[]; infographic: Infographic | null; diagrams: Diagram[] }
export const FORMATS: Format[] = ["carousel", "infographic", "diagram"];
// The first ticked format with no ticked size that serves it, mirroring the server's check.
export function unservedFormat(formats: Record<Format, boolean>, presets: PresetId[]): Format | null {
  return FORMATS.find((f) => formats[f] && !presets.some((p) => PRESET_FORMATS[p].includes(f))) ?? null;
}
export interface GlossedPassage extends Passage { gloss: string | null }
// What the editor sends back: `n` is the slide's number before the edit, null for a new slide.
export interface SlideEdit { n: number | null; layout: LayoutId; slots: Record<string, unknown>; figureImageId: number | null; take: string | null; claims: Pick<Claim, "text" | "kind" | "passageIds">[] }
export const WORKING_STATES: ProjectState[] = ["reading", "scripting", "rendering", "deriving", "producing"];
