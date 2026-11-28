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
}

export interface ConnectorInfo {
  id: string;
  name: string;
  modes: string[];
  mode: string;
  enabled: boolean;
  status: "signed_in" | "signed_out" | "unknown";
  checkedAt: number | null;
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
