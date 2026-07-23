# Edtho — AWS Lambda Deployment Guide

## Prerequisites

| Tool | Version | Install |
|------|---------|---------|
| Node.js | 20.x | https://nodejs.org |
| npm | ≥9 | bundled with Node |
| AWS CLI | ≥2 | https://aws.amazon.com/cli/ |
| Serverless Framework | ≥3 | `npm install -g serverless` |

---

## 1. Configure AWS Credentials

```bash
aws configure
# Enter: AWS Access Key ID, Secret Access Key, region (e.g. us-east-1), output format (json)
```

The IAM user/role needs these permissions:
- `AWSLambdaFullAccess`
- `AmazonAPIGatewayAdministrator`
- `IAMFullAccess` (for creating Lambda execution role)
- `CloudFormationFullAccess`
- `CloudWatchLogsFullAccess`
- `AmazonSSMReadOnlyAccess` (if using SSM for secrets)

---

## 2. Install Dependencies

```bash
npm install
```

This installs `serverless-http`, `serverless`, `serverless-offline`, and all existing dependencies.

---

## 3. Set Environment Variables

### Option A — Plain text in serverless.yml (quick start, not recommended for secrets)

Edit `serverless.yml` → `provider.environment` and replace the `${ssm:...}` references with your actual values.

### Option B — AWS SSM Parameter Store (recommended for production)

```bash
# Store each secret in SSM (SecureString for sensitive values)
aws ssm put-parameter --name "/edtho/MONGODB_URI" \
  --value "mongodb+srv://user:password@cluster.mongodb.net/dbname" \
  --type "SecureString"

aws ssm put-parameter --name "/edtho/CRYPTO_ACCESS_TOKEN_KEY" \
  --value "your-64-hex-key" \
  --type "SecureString"

aws ssm put-parameter --name "/edtho/CRYPTO_IV" \
  --value "your-32-hex-iv" \
  --type "SecureString"

aws ssm put-parameter --name "/edtho/ADMIN_KEY" \
  --value "your-admin-key" \
  --type "SecureString"
```

`serverless.yml` already references these as `${ssm:/edtho/VARIABLE_NAME}`.

### Option C — Local .env file (for quick testing during deploy)

The `serverless.yml` also reads from process environment:
```bash
# Set in your shell before deploying
export MONGODB_URI="mongodb+srv://..."
export CRYPTO_ACCESS_TOKEN_KEY="..."
export CRYPTO_IV="..."
export ADMIN_KEY="..."
```

---

## 4. Local Development (Lambda emulation)

Test your Lambda locally without deploying to AWS:

```bash
npm run offline
# or
npx serverless offline
```

This starts a local API Gateway emulator on **http://localhost:3000**.

All routes work exactly as on EC2:
- `GET  http://localhost:3000/api/notes/:id`
- `POST http://localhost:3000/api/notes`
- etc.

> **Note**: `IS_LOCAL=true` is automatically set by serverless-offline,
> which keeps `app.listen()` and `connectDB()` active locally.

To test cron jobs locally:
```bash
npx serverless invoke local -f cronCleanupEmpty --data '{"jobName":"delete-empty-notes"}'
npx serverless invoke local -f cronCleanupOld   --data '{"jobName":"delete-old-notes"}'
```

---

## 5. Deploy to AWS

### First deploy (creates all infrastructure)

```bash
npm run deploy
# or
npx serverless deploy --stage prod
```

This creates:
- 3 Lambda functions (`edtho-notepad-prod-api`, `edtho-notepad-prod-cronCleanupEmpty`, `edtho-notepad-prod-cronCleanupOld`)
- 1 API Gateway HTTP API
- 2 EventBridge Scheduled Rules (cron jobs)
- IAM execution role
- CloudWatch Log Groups

At the end, the CLI prints your **API Gateway URL**:
```
endpoint: ANY - https://xxxxxxxxxx.execute-api.us-east-1.amazonaws.com/{proxy+}
```

### Deploy to dev stage

```bash
npm run deploy:dev
# or
npx serverless deploy --stage dev
```

---

## 6. Update a Single Function (fast)

After code changes, skip a full CloudFormation deploy:

```bash
# Update only the API handler (fastest)
npx serverless deploy function -f api --stage prod

# Update only cron jobs
npx serverless deploy function -f cronCleanupEmpty --stage prod
npx serverless deploy function -f cronCleanupOld   --stage prod
```

---

## 7. View Logs

```bash
# Stream live logs from the API function
npm run logs
# or
npx serverless logs -f api --stage prod --tail

# Logs from cron functions
npx serverless logs -f cronCleanupEmpty --stage prod
npx serverless logs -f cronCleanupOld   --stage prod
```

Logs are also available in the AWS Console:
**CloudWatch → Log Groups → `/aws/lambda/edtho-notepad-prod-api`**

---

## 8. Invoke Functions Manually

```bash
# Test the cron jobs on demand
npx serverless invoke -f cronCleanupEmpty --stage prod --data '{"jobName":"delete-empty-notes"}'
npx serverless invoke -f cronCleanupOld   --stage prod --data '{"jobName":"delete-old-notes"}'
```

---

## 9. Remove the Stack

```bash
npm run remove
# or
npx serverless remove --stage prod
```

> ⚠️ This permanently deletes all Lambda functions, API Gateway, and CloudWatch logs for this stack. MongoDB data is NOT affected.

---

## Endpoint Reference

After deployment, all original routes are available at the API Gateway URL:

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/notes` | Create note |
| GET | `/api/notes/:id` | Get note |
| PUT | `/api/notes/:id` | Update note content |
| PUT | `/api/notes/:id/slug` | Update note slug |
| POST | `/api/notes/:id/password` | Set password |
| POST | `/api/notes/:id/unlock` | Unlock with password |
| GET | `/api/stats` | Admin stats (requires `x-admin-key` header) |
| POST | `/api/maintenance/cleanup` | Admin cleanup (requires `x-admin-key` header) |
| GET | `/*` | Serves static frontend files |

---

## Troubleshooting

### Cold start: "MongoDB connection timeout"
- Ensure your MongoDB Atlas cluster **Network Access** allows connections from `0.0.0.0/0` (anywhere) — Lambda IPs are dynamic.
- Or use a VPC with a NAT Gateway and whitelist that IP.

### "Cannot find module 'serverless-http'"
```bash
npm install
```

### "AccessDenied" during deploy
- Ensure your AWS IAM user has the permissions listed in section 1.

### Cron jobs not running
- Check EventBridge rules in AWS Console → **Amazon EventBridge → Rules**
- Ensure the rules are **enabled**
- Check CloudWatch Logs for the cron function

### `bcrypt` native binding error on Lambda
- If you see native module errors, add `--arch x86_64` to the deploy command or rebuild:
  ```bash
  npm rebuild bcrypt --target=20.0.0 --target_arch=x64 --target_platform=linux
  ```
- Alternatively change `architecture: arm64` in `serverless.yml` and rebuild for arm64.

---

## Architecture Diagram

```
Internet
   │
   ▼
API Gateway HTTP API
   │
   ├─ /* (ANY) ──────────────────────────► Lambda: api
   │                                          │
   │                                    Express App
   │                                    (server.js)
   │                                          │
   │                                    MongoDB Atlas
   │
EventBridge Rules
   ├─ cron(0 4 * * ? *)  ────────────► Lambda: cronCleanupEmpty
   └─ cron(30 4 * * ? *) ────────────► Lambda: cronCleanupOld
                                            │
                                      MongoDB Atlas
```
