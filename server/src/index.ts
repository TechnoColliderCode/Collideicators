import { createServer } from "node:http";
import { createApp } from "./app.js";
import { attachRealtime } from "./realtime.js";

const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || "127.0.0.1";

const app = createApp();
const server = createServer(app);
attachRealtime(server);

server.listen(port, host, () => {
  console.log(`Collideicator backend listening on http://${host}:${port}`);
});
