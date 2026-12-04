// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../web/api";
import { DraftEditor } from "../../web/pages/DraftEditor";
import { StudioPicker } from "../../web/components/StudioPicker";

const { useApi } = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../web/hooks", () => ({ useApi, go: vi.fn() }));

let root: Root;
let host: HTMLDivElement;
const draft = {
  id: 1, caption: "My edited  script #AI", siteCaptions: { x: "My short edit #AI", linkedin: "My LinkedIn edit" },
  studio: { projectId: 7, key: "piece" }, media: [], targets: [], status: "draft",
};
const piece = { key: "piece", kind: "gif", label: "GIF", width: 540, height: 675, ratio: "4:5", platforms: [], outputIds: [1], suggested: { caption: "Script #AI", xCaption: "Short script #AI" } };
const tags = { hashtags: ["#AI", "#AgentMemory"], xHashtags: ["#AI", "#Agents"] };

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  useApi.mockImplementation((url: string) => ({ data: url === "/api/connectors" ? [] : url === "/api/studio/pieces" ? [{ projectId: 7, title: "Agents", pieces: [piece] }] : draft, reload: vi.fn() }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!;
const captions = () => [...host.querySelectorAll("textarea")].map((t) => t.value);

describe("hashtag suggestions in draft UI", () => {
  it("keeps edited draft text, exposes the X version without an account selected, and saves inline tags", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue(tags);
    const put = vi.spyOn(api, "put").mockResolvedValue(draft);
    await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
    expect(captions()).toEqual([draft.caption, draft.siteCaptions.x]);
    await act(async () => button("Suggest hashtags").click());
    expect(post).toHaveBeenCalledWith("/api/studio/projects/7/caption", { key: "piece", mode: "hashtags", caption: draft.caption, xCaption: draft.siteCaptions.x });
    expect(captions()).toEqual([`${draft.caption}\n\n#AgentMemory`, `${draft.siteCaptions.x}\n\n#Agents`]);
    await act(async () => button("Suggest hashtags").click());
    expect(captions()[0]).toBe(`${draft.caption}\n\n#AgentMemory`);
    await act(async () => button("Save draft").click());
    expect(put).toHaveBeenCalledWith("/api/drafts/1", expect.objectContaining({ caption: `${draft.caption}\n\n#AgentMemory`, siteCaptions: { x: `${draft.siteCaptions.x}\n\n#Agents`, linkedin: "My LinkedIn edit\n\n#AI #AgentMemory" } }));
  });

  it("keeps X inherited after suggesting tags, saving an over-limit main caption, and editing main", async () => {
    const inherited = { ...draft, caption: "x".repeat(279), siteCaptions: {} };
    useApi.mockImplementation((url: string) => ({ data: url === "/api/connectors" ? [] : inherited, reload: vi.fn() }));
    vi.spyOn(api, "post").mockResolvedValue(tags);
    const put = vi.spyOn(api, "put").mockResolvedValue(inherited);
    await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
    await act(async () => button("Suggest hashtags").click());
    expect(captions()[0]).toBe(`${inherited.caption}\n\n#AI #AgentMemory`);
    expect(captions()[1]).toBe(captions()[0]);
    await act(async () => button("Save draft").click());
    expect(put).toHaveBeenLastCalledWith("/api/drafts/1", expect.objectContaining({ siteCaptions: {} }));

    const main = host.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(main, "My later main edit #AI");
      main.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(captions()).toEqual(["My later main edit #AI", "My later main edit #AI"]);
    await act(async () => button("Save draft").click());
    expect(put).toHaveBeenLastCalledWith("/api/drafts/1", expect.objectContaining({ caption: "My later main edit #AI", siteCaptions: {} }));
  });

  for (const length of [274, 279, 281]) {
    it(`respects a selected inheriting X target at ${length} characters without rewriting text or creating an override`, async () => {
      const selected = { ...draft, caption: "x".repeat(length), siteCaptions: {}, targets: [{ accountId: 9, platform: "x", status: "pending", scheduledAt: Date.now() + 3_600_000 }] };
      const connectors = [{ id: "x", name: "X", accounts: [{ id: 9, handle: "@me", signedIn: true }] }];
      useApi.mockImplementation((url: string) => ({ data: url === "/api/connectors" ? connectors : selected, reload: vi.fn() }));
      vi.spyOn(api, "post").mockResolvedValue(tags);
      const put = vi.spyOn(api, "put").mockResolvedValue(selected);
      await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
      await act(async () => button("Suggest hashtags").click());
      const expected = length === 274 ? `${selected.caption}\n\n#AI` : selected.caption;
      expect(captions()).toEqual([expected]);
      expect(button("Approve").disabled).toBe(length > 280);
      expect(host.textContent!.includes("X allows 280 characters")).toBe(length > 280);
      await act(async () => button("Save draft").click());
      const saved = put.mock.calls.at(-1)![1] as any;
      expect(saved.caption).toBe(expected);
      expect(saved.siteCaptions).toEqual({});
      expect(saved.targets[0]).not.toHaveProperty("captionOverride");
    });
  }

  it("does not constrain main suggestions by a selected X target with an explicit override", async () => {
    const selected = { ...draft, caption: "m".repeat(279), siteCaptions: { x: "My explicit X wording #AI" }, targets: [{ accountId: 9, platform: "x", status: "pending", scheduledAt: Date.now() + 3_600_000 }] };
    const connectors = [{ id: "x", name: "X", accounts: [{ id: 9, handle: "@me", signedIn: true }] }];
    useApi.mockImplementation((url: string) => ({ data: url === "/api/connectors" ? connectors : selected, reload: vi.fn() }));
    vi.spyOn(api, "post").mockResolvedValue(tags);
    const put = vi.spyOn(api, "put").mockResolvedValue(selected);
    await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
    await act(async () => button("Suggest hashtags").click());
    expect(captions()).toEqual([`${selected.caption}\n\n#AI #AgentMemory`, "My explicit X wording #AI\n\n#Agents"]);
    expect(button("Approve").disabled).toBe(false);
    await act(async () => button("Save draft").click());
    const saved = put.mock.calls.at(-1)![1] as any;
    expect(saved.siteCaptions.x).toBe("My explicit X wording #AI\n\n#Agents");
    expect(saved.targets[0].captionOverride).toBe(saved.siteCaptions.x);
  });

  it("uses saved target platforms while connector data is still loading", async () => {
    const selected = { ...draft, caption: "x".repeat(279), siteCaptions: {}, targets: [{ accountId: 9, platform: "x", status: "pending", scheduledAt: Date.now() + 3_600_000 }] };
    useApi.mockImplementation((url: string) => ({ data: url === "/api/connectors" ? null : selected, reload: vi.fn() }));
    vi.spyOn(api, "post").mockResolvedValue(tags);
    await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
    await act(async () => button("Suggest hashtags").click());
    expect(captions()).toEqual([selected.caption]);
  });

  it("preserves an explicit X caption at its limit and uses each override's platform budget", async () => {
    const explicit = { ...draft, siteCaptions: { x: "x".repeat(280), linkedin: "l".repeat(2900), instagram: "i".repeat(2199) } };
    useApi.mockImplementation((url: string) => ({ data: url === "/api/connectors" ? [] : explicit, reload: vi.fn() }));
    vi.spyOn(api, "post").mockResolvedValue(tags);
    const put = vi.spyOn(api, "put").mockResolvedValue(explicit);
    await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
    await act(async () => button("Suggest hashtags").click());
    await act(async () => button("Save draft").click());
    expect(put).toHaveBeenCalledWith("/api/drafts/1", expect.objectContaining({ siteCaptions: {
      x: explicit.siteCaptions.x,
      linkedin: `${explicit.siteCaptions.linkedin}\n\n#AI #AgentMemory`,
      instagram: explicit.siteCaptions.instagram,
    } }));
  });

  for (const editor of ["draft", "picker"]) {
    it(`shows hashtag suggestion progress in the ${editor}`, async () => {
      let resolve!: (value: typeof tags) => void;
      vi.spyOn(api, "post").mockImplementation(() => new Promise((done) => { resolve = done; }));
      if (editor === "draft") await act(async () => root.render(createElement(DraftEditor, { id: 1 })));
      else {
        await act(async () => root.render(createElement(StudioPicker, { onCancel: vi.fn() })));
        await act(async () => (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
      }
      await act(async () => button("Suggest hashtags").click());
      expect(button("Suggesting…").disabled).toBe(true);
      expect(button("Generate caption").disabled).toBe(true);
      await act(async () => resolve(tags));
      expect(button("Suggest hashtags").disabled).toBe(false);
    });
  }

  it("adds tags to the picked piece's script and confirms before replacing edited captions", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue(tags);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => root.render(createElement(StudioPicker, { onCancel: vi.fn() })));
    await act(async () => (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    expect(captions()).toEqual([piece.suggested.caption, piece.suggested.xCaption]);
    await act(async () => button("Suggest hashtags").click());
    expect(captions()).toEqual(["Script #AI\n\n#AgentMemory", "Short script #AI\n\n#Agents"]);
    await act(async () => button("Generate caption").click());
    expect(confirm).toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
    expect(captions()[0]).toBe("Script #AI\n\n#AgentMemory");
  });
});
