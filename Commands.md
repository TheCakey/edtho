Full redeployment = npx serverless deploy --stage prod
Stream live Lambda logs = npx serverless logs -f api --stage prod --tail

Check deployment status & endpoints = npx serverless info --stage prod
Fast code-only update (no stack change) = npx serverless deploy function -f api --stage prod
Delete full stack from AWS = npx serverless remove --stage prod
