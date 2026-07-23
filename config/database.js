const mongoose = require('mongoose');
const logger = require('./logger');

/**
 * Connect to MongoDB with connection reuse for Lambda.
 *
 * In AWS Lambda, the execution context is reused across warm invocations.
 * We check mongoose.connection.readyState before attempting a new connection
 * so we don't open a new connection on every request.
 *
 * readyState values:
 *   0 = disconnected
 *   1 = connected  ← skip reconnect
 *   2 = connecting
 *   3 = disconnecting
 */
const connectDB = async () => {
  // Reuse existing connection on warm Lambda invocations
  if (mongoose.connection.readyState === 1) {
    logger.info('MongoDB: reusing existing connection');
    return;
  }

  try {
    const conn = await mongoose.connect(process.env.MONGODB_URI, {
      // Prevent Mongoose from buffering commands when disconnected.
      // In Lambda we want to fail fast rather than queue indefinitely.
      bufferCommands: false,

      // Time to wait for a server to be selected before throwing.
      // Keeps Lambda cold start responsive.
      serverSelectionTimeoutMS: 5000,

      // Maximum time for an individual operation.
      socketTimeoutMS: 30000,
    });

    logger.info(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    logger.error('Error connecting to MongoDB:', error);

    // Do NOT call process.exit(1) in Lambda — it would crash the execution
    // context and trigger a cold start on the next invocation.
    // Throwing lets Lambda (and serverless-http) return a 500 response.
    throw error;
  }
};

module.exports = connectDB;