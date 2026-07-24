module.exports = {
  apps: [
    {
      name: "ultimulfinal",
      cwd: __dirname,
      script: "scripts/start-server.mjs",
      interpreter: "node",
      exec_mode: "fork",
      instances: 1,
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: "3000",
      },
      autorestart: true,
      max_restarts: 10,
      min_uptime: "10s",
      exp_backoff_restart_delay: 1000,
      max_memory_restart: "400M",
      time: true,
    },
  ],
};
