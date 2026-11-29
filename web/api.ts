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
