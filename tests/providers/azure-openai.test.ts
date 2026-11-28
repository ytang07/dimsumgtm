import { describe, expect, it } from "vitest";
import { createAzureProvider } from "../../server/providers/azure-openai";

const response = {
  output: [
    { type: "message", content: [{ type: "output_text", text: "Reading." }] },
    { type: "function_call", call_id: "c1", name: "read_page", arguments: "{}" },
  ],
  usage: { input_tokens: 50, output_tokens: 5 },
};

function fake() {
  const calls: any[] = [];
  return { calls, client: { responses: { create: async (b: any) => (calls.push(b), response) } } };
}

describe("azure provider", () => {
  it("maps function_call output to tool calls", async () => {
    const { client } = fake();
    const p = createAzureProvider({ apiKey: "k", endpoint: "https://e", apiVersion: "v", deployment: "d", client });
    const out = await p.generate({ system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [], maxTokens: 10 });
    expect(out.toolCalls).toEqual([{ id: "c1", name: "read_page", args: {} }]);
    expect(out.text).toBe("Reading.");
    expect(out.stop).toBe("tool_use");
    expect(out.usage).toEqual({ inputTokens: 50, outputTokens: 5 });
  });

  it("replays tool calls and sends results as function_call_output", async () => {
    const { client, calls } = fake();
    const p = createAzureProvider({ apiKey: "k", endpoint: "https://e", apiVersion: "v", deployment: "dep", client });
    await p.generate({
      system: "s",
      maxTokens: 10,
      tools: [{ name: "read_page", description: "d", parameters: { type: "object", properties: {} } }],
      messages: [
        { role: "assistant", content: [], toolCalls: [{ id: "c1", name: "read_page", args: {} }] },
        { role: "tool", results: [{ callId: "c1", content: [{ type: "text", text: "page" }] }] },
      ],
    });
    const body = calls[0];
    expect(body.model).toBe("dep");
    expect(body.instructions).toBe("s");
    expect(body.tools[0]).toMatchObject({ type: "function", name: "read_page" });
    expect(body.input).toContainEqual({ type: "function_call", call_id: "c1", name: "read_page", arguments: "{}" });
    expect(body.input).toContainEqual({ type: "function_call_output", call_id: "c1", output: "page" });
  });
});

describe("azure client choice", () => {
  it("uses the v1 base URL for /openai/v1 endpoints and the dated API otherwise", async () => {
    const { azureClientKind } = await import("../../server/providers/azure-openai");
    expect(azureClientKind("https://r.services.ai.azure.com/openai/v1")).toBe("v1");
    expect(azureClientKind("https://r.openai.azure.com/openai/v1/")).toBe("v1");
    expect(azureClientKind("https://r.openai.azure.com")).toBe("dated");
  });
});
