/**
 * PM2 Ecosystem Configuration
 *
 * IMPORTANT: This is a scheduler app - only ONE instance allowed!
 * Multiple instances would cause duplicate scheduled runs.
 *
 * Usage:
 *   pnpm global add pm2
 *   pm2 start ecosystem.config.cjs
 *   pm2 logs xhs-agent
 *   pm2 stop xhs-agent
 *   pm2 startup  # Auto-start on boot
 */

const fs = require('fs');
const path = require('path');

// Load .env file manually
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) {
    console.warn('Warning: .env file not found at', envPath);
    return {};
  }

  const envContent = fs.readFileSync(envPath, 'utf-8');
  const env = {};

  envContent.split('\n').forEach(line => {
    const trimmed = line.trim();
    // Skip comments and empty lines
    if (!trimmed || trimmed.startsWith('#')) return;

    const [key, ...valueParts] = trimmed.split('=');
    if (key) {
      let value = valueParts.join('=');
      // Remove quotes if present
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      env[key.trim()] = value;
    }
  });

  return env;
}

const envVars = loadEnv();

module.exports = {
  apps: [
    {
      name: 'xhs-agent',
      script: 'npx',
      args: 'tsx src/index.ts --scheduled',
      cwd: '/root/xhs-insurance-agent',
      interpreter: 'none',

      // Environment - load from .env
      env: {
        NODE_ENV: 'production',
        ...envVars,
      },

      // Process management
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',

      // Logging
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: './data/logs/pm2-error.log',
      out_file: './data/logs/pm2-out.log',
      merge_logs: true,

      // Restart policy
      restart_delay: 60000,  // 1 minute delay on restart
      max_restarts: 10,
      min_uptime: '10s',
    },
  ],
};
