// Tests never reach ElevenLabs: the repo's own .env.local holds a real key, and a stray call would spend Yujian's credits.
// Voicing tests inject `deps.tts`; anything else that tries the real API fails loudly here.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("api.elevenlabs.io")) throw new Error(`Tests may not call ElevenLabs (${url}). Inject deps.tts instead.`);
  return realFetch(input, init);
}) as typeof fetch;
