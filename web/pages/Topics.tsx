import { useState } from "react";
import { api, PLATFORM_NAMES, type Model, type Topic } from "../api";
import { ErrorNote, ModelSelect, PageHead } from "../components/common";
import { useApi } from "../hooks";

interface PostItem {
  id: number;
  url: string;
  platform: string;
  handle: string;
  text: string | null;
  publishedAt: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  untagged: boolean;
  topics: { id: number; name: string; setBy: "model" | "user" }[];
}

const fmt = (n: number | null) => (n == null ? "—" : n.toLocaleString());

export function Topics() {
  const topics = useApi<Topic[]>("/api/topics");
  const [filters, setFilters] = useState({ platform: "", topic: "", untagged: false, q: "" });
  const qs = new URLSearchParams({
    ...(filters.platform && { platform: filters.platform }),
    ...(filters.topic && { topic: filters.topic }),
    ...(filters.untagged && { untagged: "1" }),
    ...(filters.q && { q: filters.q }),
  }).toString();
  const posts = useApi<{ total: number; items: PostItem[] }>(`/api/posts?${qs}`, [qs]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const models = useApi<Model[]>("/api/models");
  const [modelId, setModelId] = useState<number | null>(null);
  const [tagging, setTagging] = useState(false);
  const [tagResult, setTagResult] = useState<string | null>(null);

  const tagAll = () =>
    act(async () => {
      setTagging(true);
      setTagResult(null);
      try {
        const r = await api.post<{ posts: number; tagged: number; suggested: string[] }>("/api/topics/tag-all", { modelId });
        setTagResult(
          `Tagged ${r.tagged} of ${r.posts} posts.` + (r.suggested.length ? ` ${r.suggested.length} new suggestions below.` : ""),
        );
      } finally {
        setTagging(false);
      }
    });

  const active = (topics.data ?? []).filter((t) => t.status === "active");
  const suggested = (topics.data ?? []).filter((t) => t.status === "suggested");
  const act = async (fn: () => Promise<unknown>) => {
    try {
      setError(null);
      await fn();
      await topics.reload();
      await posts.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const setTags = (p: PostItem, ids: number[]) => act(() => api.put(`/api/posts/${p.id}/topics`, { topicIds: ids }));

  return (
    <>
      <PageHead title="Topics">
        New posts are tagged against this list as they're collected. A post that names a topic, even as a hashtag, always gets it. Your own tag changes are always kept.
      </PageHead>
      <ErrorNote error={error} />

      <section className="panel stack">
        <div className="row">
          {active.map((t) => (
            <span key={t.id} className="tag">
              {t.name}
              <button aria-label={`Remove ${t.name}`} onClick={() => confirm(`Remove the topic "${t.name}" and its tags?`) && act(() => api.del(`/api/topics/${t.id}`))}>
                ×
              </button>
            </span>
          ))}
          {!active.length && <span className="faint">No topics yet. Add the subjects you post about.</span>}
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void act(() => api.post("/api/topics", { name })).then(() => setName(""));
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="AI agents" aria-label="New topic" />
          <button type="submit" disabled={!name.trim()}>Add topic</button>
        </form>
        <div className="row tag-all">
          {models.data && models.data.length > 0 && <ModelSelect models={models.data} value={modelId} onChange={setModelId} />}
          <button className="primary" disabled={!modelId || tagging} onClick={() => void tagAll()}>
            {tagging ? "Tagging posts…" : "Tag all posts"}
          </button>
          <span className="faint grow">{tagResult ?? "Run after adding topics so posts you've already collected get them too. Only adds tags."}</span>
        </div>
        {suggested.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <h3>Suggested from your posts</h3>
            <p className="faint">Suggestions aren't used in reports until you accept them.</p>
            <div className="row">
              {suggested.map((t) => (
                <span key={t.id} className="tag">
                  {t.name}
                  <button onClick={() => act(() => api.patch(`/api/topics/${t.id}`, { status: "active" }))}>Accept</button>
                  <button onClick={() => act(() => api.patch(`/api/topics/${t.id}`, { status: "rejected" }))}>Reject</button>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="section">
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 className="grow">Posts {posts.data ? <span className="faint">({posts.data.total})</span> : null}</h2>
          <input placeholder="Search text" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Search post text" />
          <select value={filters.platform} onChange={(e) => setFilters({ ...filters, platform: e.target.value })} aria-label="Platform">
            <option value="">All platforms</option>
            {Object.entries(PLATFORM_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={filters.topic} onChange={(e) => setFilters({ ...filters, topic: e.target.value })} aria-label="Topic">
            <option value="">All topics</option>
            {active.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={filters.untagged} onChange={(e) => setFilters({ ...filters, untagged: e.target.checked })} /> Without a topic</label>
        </div>
        {posts.data && !posts.data.items.length && <div className="empty">No posts match. Collected posts show up here.</div>}
        {posts.data && posts.data.items.length > 0 && (
          <table className="posts">
            <thead><tr><th>Post</th><th>Topics</th><th className="num">Views</th><th className="num">Likes</th><th className="num">Comments</th></tr></thead>
            <tbody>
              {posts.data.items.map((p) => (
                <tr key={p.id}>
                  <td className="text">
                    <span className="platform">{PLATFORM_NAMES[p.platform] ?? p.platform}</span>{" "}
                    <span className="faint">{p.publishedAt ? new Date(p.publishedAt).toLocaleDateString() : ""}</span>
                    <p><a href={p.url} target="_blank" rel="noopener noreferrer">{p.text?.trim() || "(no text)"}</a></p>
                  </td>
                  <td>
                    <div className="tag-editor">
                      {p.topics.map((t) => (
                        <span key={t.id} className={`tag ${t.setBy === "user" ? "user" : ""}`} title={t.setBy === "user" ? "Set by you" : "Set by the model"}>
                          {t.name}
                          <button aria-label={`Remove ${t.name}`} onClick={() => setTags(p, p.topics.filter((x) => x.id !== t.id).map((x) => x.id))}>×</button>
                        </span>
                      ))}
                      <select
                        value=""
                        aria-label="Add a topic"
                        onChange={(e) => e.target.value && setTags(p, [...p.topics.map((x) => x.id), Number(e.target.value)])}
                      >
                        <option value="">+</option>
                        {active.filter((t) => !p.topics.some((x) => x.id === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </div>
                  </td>
                  <td className="num">{fmt(p.views)}</td>
                  <td className="num">{fmt(p.likes)}</td>
                  <td className="num">{fmt(p.comments)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
