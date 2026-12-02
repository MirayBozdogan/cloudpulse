# CloudPulse

CloudPulse is a small website-monitoring dashboard built to learn cloud computing through practical development. You add public websites, click Refresh, and see whether each one is up, how fast it answered, and its recent check history.

## How it works

```
Browser (index.html, app.js)
   │  fetch ?url=...  /  ?action=history&url=...
   ▼
AWS Lambda Function URL  (lambda/index.mjs)
   │  HEAD request to the site · PutItem / Query
   ▼
DynamoDB table "cloudpulse-checks"
```

- The static dashboard is served from S3/CloudFront.
- Clicking **Refresh** sends each listed website to the Lambda function, which checks it and saves the result to DynamoDB.
- **History** shows the latest 20 saved checks for one website, newest first. Reading history does not run a new check.
- The list of websites is stored in your browser (`localStorage`), not on a server.
- The Lambda rejects non-public targets and re-validates every redirect.

Details about the function, its AWS settings and IAM permissions are in [lambda/README.md](lambda/README.md).

## Run locally

1. Clone this repository.
2. Open `index.html` in your web browser.

The page calls the deployed Lambda, so checks and history need an internet connection.

## Tests

```sh
node --test app.test.cjs lambda/index.test.mjs
```

## Known limitations

- Checks run only when you click Refresh; there is no scheduled monitoring.
- New checks carry a 30-day expiry (`expiresAt`), but automatic deletion works only once DynamoDB TTL is enabled on the table. Older records have no expiry.
- The Function URL is public and has no user isolation: anyone who knows a monitored URL can request its check history.
- Pushing to Git does not deploy anything. The Lambda code and the static files are updated in AWS separately.
