import { type StyleSnapshot } from "../api";
import { ErrorNote, PageHead } from "../components/common";
import { BrandKit } from "../components/studio/BrandKit";
import { Rules } from "../components/studio/Rules";
import { StyleSettings } from "../components/studio/StyleSettings";
import { useApi } from "../hooks";

export function StyleGuide() {
  const style = useApi<StyleSnapshot>("/api/studio/style");
  const reload = async () => void (await style.reload());
  return (
    <>
      <PageHead title="Style guide">How your carousels look and read. Every project starts from this page.</PageHead>
      <ErrorNote error={style.error} />
      {style.data && (
        <div className="stack">
          <BrandKit style={style.data} reload={reload} />
          <StyleSettings style={style.data} reload={reload} />
          <Rules rules={style.data.rules} reload={reload} />
        </div>
      )}
    </>
  );
}
