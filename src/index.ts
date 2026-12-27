import "dotenv/config";
import { app } from "./app.js";

const parsedPort = Number(process.env.PORT ?? "3000");
const port =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : 3000;

const server = app.listen(port, () => {
  console.log(JSON.stringify({ event: "server_started", port }));
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ event: "server_shutting_down", signal }));

  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 5_000);
  forceTimer.unref();

  server.close(() => {
    clearTimeout(forceTimer);
    console.log(JSON.stringify({ event: "server_stopped", signal }));
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
