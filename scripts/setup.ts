import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DEFAULT_CONFIG = {
  listen: {
    host: "127.0.0.1",
    port: 8345,
    basePath: "/anthropic"
  },
  providers: {
    deepseek: {
      baseUrl: "https://api.deepseek.com/anthropic",
      authToken: "REPLACE_WITH_DEEPSEEK_TOKEN",
      models: ["deepseek-chat"]
    },
    minimax: {
      baseUrl: "https://api.minimaxi.com/anthropic",
      authToken: "REPLACE_WITH_MINIMAX_TOKEN",
      models: [
        {
          id: "minimax-m2",
          upstemModel: "MiniMax-M2",
          aliases: ["MiniMax-M2"]
        }
      ]
    }
  },
  defaultModel: "deepseek-chat"
};

export async function setupConfig(): Promise<void> {
  const cwd = process.cwd();
  const configPath = join(cwd, "ccr.config.json");

  console.log("=== Claude Code Router Setup ===\n");

  // Check if config already exists
  if (existsSync(configPath)) {
    const response = await question(`Config file already exists at ${configPath}\nDo you want to overwrite it? [y/N]: `);
    if (response.toLowerCase() !== "y") {
      console.log("Setup cancelled.");
      return;
    }
  }

  // Ask about provider tokens
  console.log("\n📝 Configuration Setup\n");

  let deepseekToken = process.env.DEEPSEEK_TOKEN || "";
  if (!deepseekToken) {
    deepseekToken = await question("Enter your DeepSeek API token (or press Enter to skip): ");
  }

  let minimaxToken = process.env.MINIMAX_TOKEN || "";
  if (!minimaxToken) {
    minimaxToken = await question("Enter your MiniMax API token (or press Enter to skip): ");
  }

  // Update config
  const config = { ...DEFAULT_CONFIG };

  if (deepseekToken.trim()) {
    config.providers.deepseek.authToken = deepseekToken.trim();
  }

  if (minimaxToken.trim()) {
    config.providers.minimax.authToken = minimaxToken.trim();
  }

  // Write config file
  try {
    writeFileSync(configPath, JSON.stringify(config, null, 2));
    console.log(`\n✅ Config created at: ${configPath}`);
  } catch (error: any) {
    console.error(`❌ Failed to write config: ${error.message}`);
    process.exit(1);
  }

  console.log("\n🚀 Quick Start:");
  console.log("  1. Start router: ccr");
  console.log("  2. Set Claude Code environment variables:");
  console.log(`     export ANTHROPIC_BASE_URL="http://127.0.0.1:8345/anthropic"`);
  console.log(`     export ANTHROPIC_AUTH_TOKEN="ccr-local"`);
  console.log("  3. In Claude Code: /model deepseek-chat or /model MiniMax-M2");
}

function question(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;

    stdout.write(prompt);

    stdin.resume();
    stdin.setEncoding("utf8");

    stdin.once("data", (data) => {
      stdin.pause();
      resolve(data.toString().trim());
    });
  });
}
