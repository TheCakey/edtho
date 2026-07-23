const winston = require('winston');
const path = require('path');

// ─────────────────────────────────────────────────────────────────────────────
// Lambda detection
// AWS automatically sets AWS_LAMBDA_FUNCTION_NAME in the execution environment.
// ─────────────────────────────────────────────────────────────────────────────
const isLambda = !!process.env.AWS_LAMBDA_FUNCTION_NAME;

// ─────────────────────────────────────────────────────────────────────────────
// Log file paths
// Lambda's filesystem is read-only except /tmp.
// Locally we use the original logs/ directory.
// ─────────────────────────────────────────────────────────────────────────────
const logDir = isLambda ? '/tmp' : path.join(__dirname, '../logs');

const logger = winston.createLogger({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: winston.format.combine(
    winston.format.timestamp({
      format: 'YYYY-MM-DD HH:mm:ss'
    }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'edutho notepad -' },
  transports: [
    new winston.transports.File({
      filename: path.join(logDir, 'error.log'),
      level: 'error'
    }),
    new winston.transports.File({
      filename: path.join(logDir, 'combined.log')
    })
  ]
});

// ─────────────────────────────────────────────────────────────────────────────
// Console transport
// In Lambda: always add Console so CloudWatch Logs captures all output.
// Locally: add Console only in non-production environments (original behavior).
// ─────────────────────────────────────────────────────────────────────────────
if (isLambda || process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({
    format: winston.format.combine(
      winston.format.colorize(),
      winston.format.simple()
    )
  }));
}

module.exports = logger;