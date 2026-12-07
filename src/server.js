import { createApp } from './app.js';
import { demoSubmissions } from './db/demoSubmissions.js';

const port = Number(process.env.PORT) || 3000;
const onRender = process.env.RENDER === 'true';
const host = onRender ? '0.0.0.0' : '127.0.0.1';
const { app, db } = createApp({
  isolateDemo: onRender,
  initialSubmissions: onRender ? demoSubmissions : []
});

const server = app.listen(port, host, () => {
  console.log(`GOV.UK Data Collection App running at http://localhost:${port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
