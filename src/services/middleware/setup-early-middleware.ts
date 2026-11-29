/**
 * Setup Early Middleware
 * Size-limited body parsing. No CORS: storage is called only by the project's API and dispatcher
 * (server-to-server), never from a browser.
 */

import express, { Express } from 'express';

const DEFAULT_BODY_LIMIT = '100kb';

export const setupEarlyMiddleware = (app: Express): void => {
  app.disable('x-powered-by');

  // Raise JSON_BODY_LIMIT (e.g. 10mb) only if seed imports need it.
  const bodyLimit = process.env.JSON_BODY_LIMIT?.trim() || DEFAULT_BODY_LIMIT;
  app.use(express.json({ limit: bodyLimit }));
  app.use(express.urlencoded({ extended: true, limit: bodyLimit }));
};
