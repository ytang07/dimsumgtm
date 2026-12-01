export type SourceKind = "blog" | "arxiv" | "file";
export type SourceStatus = "reading" | "ready" | "failed";
export interface Source { id: number; kind: SourceKind; origin: string; title: string; authors: string[]; publishedAt: number | null; mine: boolean; status: SourceStatus; error: string | null; addedAt: number; readAt: number | null }
export interface Passage { id: number; sourceId: number; n: number; section: string | null; text: string }
export interface SourceImage { id: number; sourceId: number; n: number; path: string; width: number; height: number; caption: string | null; description: string | null; slideWorthy: boolean }
export interface ReadResult { kind: SourceKind; origin: string; title: string; authors: string[]; publishedAt: number | null; paragraphs: { section: string | null; text: string }[]; images: { bytes: Buffer; caption: string | null }[] } // images already PNG
export type LayoutId = "cover" | "point" | "list" | "grid" | "stat" | "quote" | "figure" | "comparison" | "closing";
export interface Claim { text: string; kind: "fact" | "comparison" | "quote"; passageIds: number[]; status: "traced" | "flagged" | "kept"; reason: string | null; keptAt: number | null }
export interface Slide { n: number; layout: LayoutId; slots: Record<string, unknown>; figureImageId: number | null; take: string | null; claims: Claim[]; issues: string[]; changedInReview: boolean }
export type ProjectState = "reading" | "angles" | "scripting" | "script" | "rendering" | "carousel" | "deriving" | "producing" | "review" | "done" | "failed";
export interface Angle { hook: string; audience: string; argument: string; slideCount: number }
export interface Project { id: number; title: string; modelId: number; presets: PresetId[]; sourceIds: number[]; state: ProjectState; failedFrom: ProjectState | null; error: string | null; progress: string | null; angles: Angle[]; contextNote: string | null; chosenAngle: Angle | null; usage: { inputTokens: number; outputTokens: number }; formats: Record<Format, boolean>; pauseAfterCarousel: boolean; derivedStale: boolean; diagramNote: string | null; notePending: boolean; voiceChars: number; createdAt: number; updatedAt: number }
export type PresetId = "carousel-4x5" | "carousel-3x4" | "shorts-9x16" | "square" | "landscape";
export type Format = "carousel" | "infographic" | "diagram";
export const FORMATS: Format[] = ["carousel", "infographic", "diagram"];

// The one-page infographic: 3 points in one column or 4 in a 2×2 grid.
export interface InfoPoint { label: string; text: string; claims: Claim[] }
export interface Infographic { title: string; subtitle: string | null; points: InfoPoint[]; stat: { value: string; label: string; claims: Claim[] } | null; take: string | null; credits: string | null; issues: string[] }

// A diagram to animate: redrawn from a source figure (sourceImageId) or an invented flow (null).
export type NodeKind = "input" | "process" | "model" | "tool" | "store" | "output" | "actor" | "decision";
export const NODE_KINDS: NodeKind[] = ["input", "process", "model", "tool", "store", "output", "actor", "decision"];
export interface DNode { id: string; label: string; kind: NodeKind; group: string | null; passageIds: number[] }
export interface DEdge { from: string; to: string; label: string | null }
export interface DGroup { id: string; label: string }
export interface DStep { nodeIds: string[]; edgeIds: number[]; caption: string; claim: Claim }
// hook: why it matters (the post's cover); answer: what it shows (the closing slide), traced as answerClaim; placeAfter: the main carousel slide its build-up follows (the strongest diagram only).
// What Yujian says over a diagram: the intro (title card), a line per step, the outro (the answer). `edited` marks lines he wrote
// himself (intro, steps…, outro), which nothing rewrites; `notes` are the StoryScope check's.
export interface Narration { intro: string; steps: string[]; outro: string; edited: boolean[]; notes: string[] }
export interface VoiceSegment { text: string; file: string; seconds: number }
export interface DiagramVoice { voiceId: string; modelId: string; segments: VoiceSegment[] }
export interface Diagram { n: number; title: string; sourceImageId: number | null; nodes: DNode[]; edges: DEdge[]; groups: DGroup[]; steps: DStep[]; hook: string; answer: string; answerClaim: Claim; placeAfter: number | null; narration: Narration; voice: DiagramVoice | null; issues: string[] }
