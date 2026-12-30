// Explicit local demo. This entry point never connects to the deployment database or sends email.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

async function startDemo({ host = '127.0.0.1', port = 3000, configure } = {}) {
  if (process.env.NODE_ENV === 'production') throw new Error('Use server.js for production.');
  const dir = path.resolve(__dirname, '../.saturn-demo');
  const dbPath = path.join(dir, 'db');
  fs.mkdirSync(dbPath, { recursive: true });
  const keys = path.join(dir, 'keys');
  if (!fs.existsSync(keys)) fs.writeFileSync(keys, crypto.randomBytes(64).toString('hex'), { mode: 0o600 });
  const secrets = fs.readFileSync(keys, 'utf8');
  process.env.JWT_SECRET = secrets.slice(0, 64);
  process.env.REFRESH_TOKEN_SECRET = secrets.slice(64);
  process.env.REDIS_URL = '';
  const mongo = await MongoMemoryReplSet.create({
    // Upload reservations require transactions. Keep the single member and its address stable across demo restarts.
    instanceOpts: [{ dbPath, port: 27137 }],
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { downloadDir: path.join(dir, 'bin') },
  });
  await mongoose.connect(mongo.getUri('saturn_demo'));
  const app = require('./app');
  app.locals.demo = true;
  const { createChallenges, demoStore } = require('./services/signupOtp');
  app.locals.signupChallenges = createChallenges(demoStore());
  const dist = path.resolve(__dirname, '../frontend/dist');
  configure?.(app);
  app.use(express.static(dist));
  app.get('/{*path}', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  const server = app.listen(port, host, () => console.log(`Saturn demo: http://${host}:${port} • use test accounts only`));
  async function cleanup() {
    server.close();
    await mongoose.disconnect();
    await mongo.stop({ doCleanup: false });
    process.exit();
  }
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
}
module.exports = startDemo;
if (require.main === module) startDemo().catch(err => { console.error(err); process.exit(1); });
