// og:title reads `<name> on Instagram: "<caption>"`.
export function captionFromOgTitle(title: string | null | undefined): string | undefined {
  const m = /on Instagram: "([\s\S]*)"\s*$/.exec(title ?? "");
  return m?.[1].trim() || undefined;
}
