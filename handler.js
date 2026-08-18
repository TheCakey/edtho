"use strict";

/**
 * handler.js — AWS Lambda entry point
 *
 * This file is the Lambda entry point. It wraps the existing Express app
 * with `serverless-http` so that API Gateway HTTP API events are translated
 * into Express req/res objects. No business logic lives here.
 *
 * Exports:
 *   - handler      : handles all API Gateway HTTP requests
 *   - cronHandler  : invoked by EventBridge Scheduled Rules (replaces node-cron)
 */

const serverless = require("serverless-http");
const connectDB = require("./config/database");
const logger = require("./config/logger");

// ---------------------------------------------------------------------------
// DATABASE — Connect once at module load time (outside handler function).
// In Lambda, the execution environment is reused across warm invocations,
// so this connection will be reused without reconnecting every request.
// ---------------------------------------------------------------------------
connectDB();

// ---------------------------------------------------------------------------
// HTTP HANDLER — wraps Express app for API Gateway HTTP API
// ---------------------------------------------------------------------------
const app = require("./server");

/**
 * Main Lambda handler for all HTTP requests routed via API Gateway.
 * serverless-http translates the API Gateway event into an Express
 * req/res cycle and back to a Lambda response.
 */
const serverlessHandler = serverless(app, {
  // Binary MIME types — API Gateway will base64-encode these responses
  // so that binary assets (images, fonts, etc.) are served correctly.
  binary: [
    "image/*",
    "font/*",
    "application/font-woff",
    "application/font-woff2",
    "application/vnd.ms-fontobject",
    "application/octet-stream",
  ],
});

module.exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDB();
  return serverlessHandler(event, context);
};
