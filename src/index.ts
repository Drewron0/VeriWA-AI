import "dotenv/config";
import { app } from "./app.js";
import { disposeSenderRateLimiter } from "./features/webhook/rateLimiter.js";

// Gowa Secret Check
const webhookSecret = process.env.GOWA_WEBHOOK_SECRET?.trim() ?? "";
if (webhookSecret.length === 0) {
  console.error(
    JSON.stringify({
      event: "startup_failed",
      reason: "GOWA_WEBHOOK_SECRET is required in .env"
    })
  );
  process.exit(1);
}

// Start the server
const parsedPort = Number(process.env.PORT ?? "3000");
const port =
  Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
    ? parsedPort
    : 3000;

const server = app.listen(port, () => {
  console.log(JSON.stringify({ event: "server_started", port }));
});

// Shutdown server function
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ event: "server_shutting_down", signal }));

  const forceTimer = setTimeout(() => {
    disposeSenderRateLimiter();
    process.exit(0);
  }, 5_000);
  forceTimer.unref();

  server.close(() => {
    clearTimeout(forceTimer);
    disposeSenderRateLimiter();
    console.log(JSON.stringify({ event: "server_stopped", signal }));
    process.exit(0);
  });
}

// Trigger shutdown function
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
