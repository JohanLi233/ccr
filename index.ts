import { loadConfig } from "./src/config";
import { startRouter } from "./src/router";

try {
  const config = await loadConfig();
  const server = startRouter(config);

  console.log(
    `ccr listening on http://${server.hostname}:${server.port}${config.listen.basePath}`,
  );

  // Handle graceful shutdown
  const shutdown = () => {
    console.log("\nShutting down ccr...");
    server.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // Keep the process alive
  await new Promise(() => {});
} catch (error) {
  console.error("Failed to start ccr:", error instanceof Error ? error.message : String(error));
  process.exit(1);
}
