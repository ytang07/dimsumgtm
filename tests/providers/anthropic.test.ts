import { describe, expect, it } from "vitest";
import fixture from "../fixtures/anthropic-tool-use.json";
import { createAnthropicProvider } from "../../server/providers/anthropic";

function fakeClient(response: unknown) {
  const calls: any[] = [];
  return { calls, client: { messages: { create: async (p: any) => (calls.push(p), response) } } };
}

describe("anthropic provider", () => {
  it("maps tool_use blocks to tool calls", async () => {
    const { client } = fakeClient(fixture);
    const p = createAnthropicProvider({ apiKey: "k", model: "claude-opus-5-5", client });
    const out = await p.generate({ system: "s", messages: [{ role: "user", content: [{ type: "text", text: "go" }] }], tools: [], maxTokens: 100 });
    expect(out.toolCalls).toEqual([{ id: "toolu_1", name: "navigate", args: { url: "https://x.com" } }]);
    expect(out.text).toBe("Opening the profile.");
    expect(out.stop).toBe("tool_use");
    expect(out.usage).toEqual({ inputTokens: 120, outputTokens: 30 });
  });

  it("sends tool results as tool_result blocks and images as base64", async () => {
    const { client, calls } = fakeClient(fixture);
    const p = createAnthropicProvider({ apiKey: "k", model: "m", client });
    await p.generate({
      system: "s",
      maxTokens: 10,
      tools: [{ name: "navigate", description: "d", parameters: { type: "object", properties: {} } }],
      messages: [
        { role: "user", content: [{ type: "image", mediaType: "image/png", base64: "AAA" }] },
        { role: "assistant", content: [], toolCalls: [{ id: "t1", name: "navigate", args: { url: "u" } }] },
        { role: "tool", results: [{ callId: "t1", content: [{ type: "text", text: "nope" }], isError: true }] },
      ],
    });
    const sent = calls[0];
    expect(sent.tools[0]).toEqual({ name: "navigate", description: "d", input_schema: { type: "object", properties: {} } });
    expect(sent.messages[0].content[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } });
    expect(sent.messages[1].content[0]).toEqual({ type: "tool_use", id: "t1", name: "navigate", input: { url: "u" } });
    expect(sent.messages[2].role).toBe("user");
    expect(sent.messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1", is_error: true });
  });
});
