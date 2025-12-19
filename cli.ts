#!/usr/bin/env bun

import { loadConfig } from "./src/config";
import { startRouter } from "./src/router";
import { existsSync } from "node:fs";
import { writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { spawn } from "bun";

const PID_FILE = "ccr.pid";
const LOG_FILE = "ccr.log";

function showHelp() {
  console.log(`
ccr - Claude Code Router

Usage:
  ccr                    Start the router in foreground (default)
  ccr start              Start the router as a background daemon
  ccr stop               Stop the background daemon
  ccr restart            Restart the background daemon
  ccr status             Check if the daemon is running
  ccr --help, -h         Show this help message

Environment Variables:
  CCR_CONFIG_PATH        Path to configuration file
  API_TIMEOUT_MS         Request timeout in milliseconds

Examples:
  ccr                    # Run in foreground
  ccr start              # Start as daemon
  ccr stop               # Stop daemon
  ccr status             # Check status
`);
}

function getPid(): number | null {
  if (!existsSync(PID_FILE)) {
    return null;
  }
  try {
    const content = readFileSync(PID_FILE, "utf8").trim();
    const pid = parseInt(content, 10);
    if (isNaN(pid) || pid <= 0) {
      return null;
    }
    return pid;
  } catch {
    return null;
  }
}

function savePid(pid: number) {
  writeFileSync(PID_FILE, pid.toString());
}

function removePidFile() {
  if (existsSync(PID_FILE)) {
    unlinkSync(PID_FILE);
  }
}

function isProcessRunning(pid: number): boolean {
  try {
    // Send signal 0 to check if process exists
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function startDaemon() {
  const pid = getPid();
  if (pid && isProcessRunning(pid)) {
    console.log(`ccr is already running (PID: ${pid})`);
    return;
  }

  // Clean up stale PID file if process is not running
  if (pid && !isProcessRunning(pid)) {
    console.log(`Removing stale PID file for process ${pid}`);
    removePidFile();
  }

  console.log("Starting ccr daemon...");

  // Start the server in a child process with output redirected to log file
  const child = spawn(["bun", "run", "index.ts"], {
    stdout: Bun.file(LOG_FILE, { create: true }),
    stderr: Bun.file(LOG_FILE, { create: true }),
    env: { ...process.env },
  });

  // Write PID file
  savePid(child.pid!);

  console.log(`ccr daemon started with PID: ${child.pid}`);
  console.log(`Logs will be written to: ${LOG_FILE}`);

  // Detach from child process and let it run independently
  child.unref();
}

async function stopDaemon() {
  const pid = getPid();
  if (!pid) {
    console.log("No ccr daemon is running (no PID file found)");
    return;
  }

  if (!isProcessRunning(pid)) {
    console.log(`ccr daemon (PID: ${pid}) is not running. Removing PID file.`);
    removePidFile();
    return;
  }

  try {
    console.log(`Stopping ccr daemon (PID: ${pid})...`);
    process.kill(pid, "SIGTERM");

    // Wait for process to exit (max 5 seconds)
    const maxWaitTime = 5000; // 5 seconds
    const startTime = Date.now();
    while (isProcessRunning(pid) && Date.now() - startTime < maxWaitTime) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    if (isProcessRunning(pid)) {
      console.log(`Process did not exit after ${maxWaitTime}ms, sending SIGKILL...`);
      process.kill(pid, "SIGKILL");

      // Wait a bit more
      await new Promise(resolve => setTimeout(resolve, 500));

      if (isProcessRunning(pid)) {
        console.error(`Failed to kill ccr daemon (PID: ${pid})`);
        return;
      }
    }

    console.log(`Stopped ccr daemon (PID: ${pid})`);
  } catch (error) {
    console.error(`Failed to stop ccr daemon (PID: ${pid}):`, error);
  }

  // Remove PID file
  removePidFile();
}

function showStatus() {
  const pid = getPid();
  if (!pid) {
    console.log("ccr daemon is not running (no PID file found)");
    return;
  }

  if (isProcessRunning(pid)) {
    console.log(`ccr daemon is running (PID: ${pid})`);
    console.log(`Log file: ${LOG_FILE}`);
  } else {
    console.log(`ccr daemon (PID: ${pid}) is not running. PID file may be stale.`);
  }
}

async function restartDaemon() {
  await stopDaemon();
  // Wait a bit for process to fully stop
  await new Promise(resolve => setTimeout(resolve, 1000));
  await startDaemon();
}

async function startForeground() {
  try {
    const config = await loadConfig();
    const server = startRouter(config);

    console.log(
      `ccr listening on http://${server.hostname}:${server.port}${config.listen.basePath}`,
    );

    // Handle graceful shutdown
    const shutdown = () => {
      console.log("\nShutting down...");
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
}

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    // Default behavior: start in foreground
    await startForeground();
    return;
  }

  const command = args[0];

  switch (command) {
    case "start":
      await startDaemon();
      break;
    case "stop":
      await stopDaemon();
      break;
    case "restart":
      await restartDaemon();
      break;
    case "status":
      showStatus();
      break;
    case "--help":
    case "-h":
      showHelp();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      console.error("Use 'ccr --help' for usage information.");
      process.exit(1);
  }
}

main();
