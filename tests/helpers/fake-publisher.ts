import type { PublishCtx, Publisher } from "../../server/connectors/define";

export function fakePublisher(run: (ctx: PublishCtx) => Promise<{ url?: string }> = async (ctx) => (ctx.submitting(), { url: "https://x.com/me/status/1" })) {
  const calls: PublishCtx[] = [];
  const publisher: Publisher = {
    async publish(ctx) {
      calls.push(ctx);
      return run(ctx);
    },
  };
  return { publisher, calls };
}
