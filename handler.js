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


// ---------------------------------------------------------------------------
// CRON HANDLER — invoked by AWS EventBridge Scheduled Rules.
// Replaces the node-cron jobs that cannot run in Lambda's ephemeral processes.
//
// EventBridge passes a `detail-type` or custom `source` field in the event.
// We use a `jobName` field in the event detail to route to the right job.
//
// Configured in serverless.yml:
//   - cronCleanupEmpty  : fires at 4:00 AM UTC daily
//   - cronCleanupOld    : fires at 4:30 AM UTC daily
// ---------------------------------------------------------------------------

// Import models needed for cron jobs
const Note = require("./models/Note");
const JobLog = require("./models/JobLog");

/**
 * Handles EventBridge scheduled events for cleanup cron jobs.
 * @param {Object} event - EventBridge event object. Must contain:
 *   event.jobName = "delete-empty-notes" | "delete-old-notes"
 */
module.exports.cronHandler = async (event) => {
  logger.info(`Cron triggered. Event: ${JSON.stringify(event)}`);

  const jobName = event.jobName || event?.detail?.jobName;

  try {
    if (jobName === "delete-empty-notes") {
      // -----------------------------------------------------------------------
      // JOB 1: Delete notes with empty/null content (was cron.schedule "0 4 * * *")
      // -----------------------------------------------------------------------
      const result = await Note.deleteMany({
        $or: [{ content: null }, { content: "" }],
      });

      await JobLog.create({
        jobName: "delete-empty-notes",
        totalCount: result.deletedCount,
      });

      logger.info(
        `Cron [delete-empty-notes]: Deleted ${result.deletedCount} empty notes`,
      );

      return {
        statusCode: 200,
        body: JSON.stringify({
          job: "delete-empty-notes",
          deleted: result.deletedCount,
        }),
      };
    } else if (jobName === "delete-old-notes") {
      // -----------------------------------------------------------------------
      // JOB 2: Delete notes not visited in over a year (was cron.schedule "30 4 * * *")
      // -----------------------------------------------------------------------
      const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

      const result = await Note.deleteMany({
        lastVisitedAt: { $lt: oneYearAgo },
      });

      await JobLog.create({
        jobName: "delete-old-notes",
        totalCount: result.deletedCount,
      });

      logger.info(
        `Cron [delete-old-notes]: Deleted ${result.deletedCount} notes not visited in over a year`,
      );

      return {
        statusCode: 200,
        body: JSON.stringify({
          job: "delete-old-notes",
          deleted: result.deletedCount,
        }),
      };
    } else {
      logger.warn(`Cron: Unknown jobName received: ${jobName}`);
      return {
        statusCode: 400,
        body: JSON.stringify({ error: `Unknown job: ${jobName}` }),
      };
    }
  } catch (error) {
    logger.error("Cron job error:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: "Cron job failed",
        details: error.message,
      }),
    };
  }
};
