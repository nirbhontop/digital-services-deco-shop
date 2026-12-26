// Optional PM2 ecosystem for bare-metal Windows RDP installs.
// Usage: pm2 start deploy/pm2/ecosystem.config.cjs && pm2 save && pm2 startup
// For NSSM, see DEPLOY.md (service wrapper for `npm run start` or PM2).
module.exports = {
  apps: [
    {
      name: "decor-vault",
      cwd: "E:\\projects\\coding\\deco-web",
      script: "node_modules/next/dist/bin/next",
      args: "start -H 127.0.0.1 -p 3000",
      interpreter: "node",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      watch: false,
      max_restarts: 20,
      restart_delay: 3000,
      env: {
        NODE_ENV: "production",
        PORT: "3000",
      },
      out_file: "logs/pm2-out.log",
      error_file: "logs/pm2-error.log",
      merge_logs: true,
      time: true,
    },
  ],
};
