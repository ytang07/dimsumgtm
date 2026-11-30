import type { SourceDetail as Detail } from "../../api";

export function SourceDetail({ source }: { source: Detail }) {
  return (
    <section className="panel stack" aria-label={`Contents of ${source.title}`}>
      <h2>{source.title}</h2>
      {source.status === "reading" && <p className="muted">Still reading this source…</p>}
      {source.images.length > 0 && (
        <>
          <h3>Images</h3>
          <ul className="lib-images">
            {source.images.map((im) => (
              <li key={im.id}>
                <img src={`/api/studio/images/${im.id}`} alt={im.description ?? im.caption ?? `Image ${im.n}`} loading="lazy" />
                <div className="stack">
                  {im.slideWorthy && <span className="tag user">Slide-worthy</span>}
                  {im.description && <span>{im.description}</span>}
                  {im.caption && <span className="faint">{im.caption}</span>}
                  <span className="faint">{im.width} × {im.height}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Passages</h3>
      {source.passages.length === 0 ? (
        <p className="muted">No passages yet.</p>
      ) : (
        <ol className="lib-passages">
          {source.passages.map((p) => (
            <li key={p.id}>
              <span className="tag">P{p.id}</span>
              <div>
                {p.section && <div className="faint">{p.section}</div>}
                <p>{p.text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
