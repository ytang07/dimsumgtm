import type { Connector } from "../../server/connectors/define";
import { AnalyticsRecord } from "../../server/connectors/analytics";

export function testConnector(overrides: Partial<Connector> = {}): Connector {
  return {
    id: "test",
    name: "Test",
    kind: "site",
    domains: ["127.0.0.1"],
    modes: ["browser", "desktop"],
    defaultMode: "browser",
    auth: {
      loginUrl: "http://127.0.0.1/login",
      checkSignedIn: async () => ({ signedIn: true, handle: "@me" }),
    },
    limits: { minDelayMs: 0, maxPages: 20, maxSteps: 20, maxMinutes: 5 },
    capabilities: {
      "analytics.read": {
        access: "read",
        startUrls: () => ["http://127.0.0.1/analytics"],
        playbook: "Read the numbers and call record.",
        output: AnalyticsRecord,
        allowTypeInto: [],
      },
    },
    ...overrides,
  };
}
