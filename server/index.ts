import { buildApp } from "./app";

const port = Number(process.env.PORT ?? 4317);
const app = await buildApp({});
await app.listen({ host: "127.0.0.1", port });
console.log(`Agent Hub running at http://127.0.0.1:${port}`);
