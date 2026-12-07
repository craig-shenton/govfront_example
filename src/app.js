import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import nunjucks from 'nunjucks';
import { createDatabase } from './db/database.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createFormRoutes } from './routes/formRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Create and configure the Express application.
 * @param {object} [options]
 * @param {string} [options.dbPath]
 * @param {string} [options.sessionSecret]
 * @param {object[]} [options.initialSubmissions] Submissions to add if the database is empty
 */
export function createApp({
  dbPath = path.join(rootDir, 'data', 'submissions.sqlite'),
  sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  initialSubmissions = []
} = {}) {
  const app = express();
  const onRender = process.env.RENDER === 'true';
  if (onRender) {
    app.set('trust proxy', 1);
  }
  const db = createDatabase(dbPath, { initialSubmissions });

  app.locals.db = db;

  // Per-request CSP nonce for GOV.UK Frontend inline bootstrap script
  app.use((_req, res, next) => {
    res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
    next();
  });

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", (_req, res) => `'nonce-${res.locals.cspNonce}'`],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          upgradeInsecureRequests: null
        }
      }
    })
  );

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  app.use(
    session({
      name: 'govuk_dc_sid',
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production'
      }
    })
  );

  app.use(express.static(path.join(rootDir, 'public')));

  const nunjucksEnv = nunjucks.configure(
    [
      path.join(__dirname, 'views'),
      path.join(rootDir, 'node_modules', 'govuk-frontend', 'dist')
    ],
    {
      autoescape: true,
      express: app,
      noCache: process.env.NODE_ENV !== 'production'
    }
  );
  nunjucksEnv.addGlobal('govukRebrand', true);
  app.set('view engine', 'njk');
  app.set('nunjucksEnv', nunjucksEnv);

  app.use('/', createFormRoutes(db));
  app.use('/', createAdminRoutes(db));

  // 404 handler
  app.use((_req, res) => {
    res.status(404).render('error.njk', {
      pageTitle: 'Page not found',
      heading: 'Page not found',
      message: 'If you typed the web address, check it is correct.'
    });
  });

  // Error handler
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).render('error.njk', {
      pageTitle: 'Sorry, there is a problem with the service',
      heading: 'Sorry, there is a problem with the service',
      message: 'Try again later.'
    });
  });

  return { app, db };
}
