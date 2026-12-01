import type { Page } from "playwright-core";
import type { ZodType } from "zod";

export type Mode = "browser" | "desktop" | "api";

export interface DiscoveredAccount {
  externalId: string;
  handle: string;
  kind: "personal" | "company_page" | "creator";
  // false: add it with collection turned off (the user opts in on the Connectors page).
  collect?: boolean;
}

export interface CapabilityCtx {
  page: Page;
  account: DiscoveredAccount;
  since: Date;
  refreshSince: Date;
  pace(): Promise<void>;
  log?(message: string): void;
}

export interface Capability {
  access: "read" | "write";
  startUrls(account: DiscoveredAccount): string[];
  playbook: string;
  output: ZodType;
  run?(ctx: CapabilityCtx): Promise<unknown[]>;
  allowTypeInto: string[];
}

export interface PublishCtx {
  page: Page;
  account: DiscoveredAccount;
  media: { path: string; kind: "image" | "video" | "pdf"; mime?: string }[];
  caption: string;
  title?: string;
  // Saves a screenshot and returns its path.
  shoot(label: "before" | "after"): Promise<string | undefined>;
  // Call right before the final Post/Share click. An error after this may mean it was published.
  submitting(): void;
  signal: AbortSignal;
}

// Drives a site's composer to publish exactly the approved content. Deterministic: never handed to the agent.
export interface Publisher {
  publish(ctx: PublishCtx): Promise<{ url?: string }>;
}

// Thrown when a poster stops before the final click, so nothing was published.
export class PostAbort extends Error {}

export interface Connector {
  id: string;
  name: string;
  kind: "site" | "tool";
  domains: string[];
  modes: Mode[];
  defaultMode: Mode;
  auth: {
    loginUrl: string;
    // The page passed in is already on one of the capability's start URLs (or the site's home).
    checkSignedIn(page: Page): Promise<{ signedIn: boolean; handle?: string }>;
    listAccounts?(page: Page): Promise<DiscoveredAccount[]>;
    accountKind?: DiscoveredAccount["kind"];
    homeUrl?: string;
  };
  limits: { minDelayMs: number; maxPages: number; maxSteps: number; maxMinutes: number };
  capabilities: Record<string, Capability>;
  publisher?: Publisher;
}

export function defineConnector(c: Connector): Connector {
  if (!c.domains.length) throw new Error(`${c.id}: domains must not be empty`);
  if (!c.modes.includes(c.defaultMode)) throw new Error(`${c.id}: defaultMode ${c.defaultMode} is not in modes`);
  return c;
}
