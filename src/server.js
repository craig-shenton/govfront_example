import { createApp } from './app.js';
import { demoSubmissions } from './db/demoSubmissions.js';

const port = Number(process.env.PORT) || 3000;
const { app, db } = createApp({
  initialSubmissions: process.env.RENDER === 'true' ? demoSubmissions : []
});

const server = app.listen(port, () => {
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
