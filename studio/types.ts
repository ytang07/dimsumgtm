export type SourceKind = "blog" | "arxiv" | "file";
export type SourceStatus = "reading" | "ready" | "failed";
export interface Source { id: number; kind: SourceKind; origin: string; title: string; authors: string[]; publishedAt: number | null; mine: boolean; status: SourceStatus; error: string | null; addedAt: number; readAt: number | null }
export interface Passage { id: number; sourceId: number; n: number; section: string | null; text: string }
export interface SourceImage { id: number; sourceId: number; n: number; path: string; width: number; height: number; caption: string | null; description: string | null; slideWorthy: boolean }
export interface ReadResult { kind: SourceKind; origin: string; title: string; authors: string[]; publishedAt: number | null; paragraphs: { section: string | null; text: string }[]; images: { bytes: Buffer; caption: string | null }[] } // images already PNG
export type LayoutId = "cover" | "point" | "list" | "stat" | "quote" | "figure" | "comparison" | "closing";
export interface Claim { text: string; kind: "fact" | "comparison" | "quote"; passageIds: number[]; status: "traced" | "flagged" | "kept"; reason: string | null; keptAt: number | null }
export interface Slide { n: number; layout: LayoutId; slots: Record<string, unknown>; figureImageId: number | null; take: string | null; claims: Claim[]; issues: string[]; changedInReview: boolean }
export type ProjectState = "reading" | "angles" | "scripting" | "script" | "rendering" | "review" | "done" | "failed";
export interface Angle { hook: string; audience: string; argument: string; slideCount: number }
export interface Project { id: number; title: string; modelId: number; presets: PresetId[]; sourceIds: number[]; state: ProjectState; failedFrom: ProjectState | null; error: string | null; progress: string | null; angles: Angle[]; contextNote: string | null; chosenAngle: Angle | null; usage: { inputTokens: number; outputTokens: number }; animate: boolean; createdAt: number; updatedAt: number }
export type PresetId = "carousel-4x5" | "square" | "landscape";
