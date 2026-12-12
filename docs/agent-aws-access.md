# Read-only AWS access for agents

Agents can read the site's AWS account (771992926532): CloudFront, Route 53,
ACM certificates, S3 bucket listings, CloudWatch metrics and alarms, and
the bill. They cannot change or delete anything, and they cannot read
secrets. Every infrastructure change still goes through a PR and a GitHub
Actions deploy.

This copies the setup in the Tranquil Woods project.

## How it works

Agents get credentials that last one hour, through
[IAM Roles Anywhere](https://docs.aws.amazon.com/rolesanywhere/latest/userguide/introduction.html),
AWS's way to give short-lived credentials to a workload that runs outside
AWS.

1. The cloud environment holds a client certificate and its private key
   (`AWS_AGENT_CERT`, `AWS_AGENT_KEY`).
2. `aws_signing_helper` signs a request with them. Roles Anywhere checks the
   certificate against our CA, the trust anchor, and returns credentials for
   the `the-blonding-room-agent-readonly` role that last one hour.
3. The AWS CLI calls the helper again whenever the credentials expire, so
   an agent never signs in.

`infra/agent-readonly.ts` defines the trust anchor, the role and the
Roles Anywhere profile. The production stage owns them, so they change on a
release, not on merge.

| Option                         | Why not                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| AWS SSO (`aws sso login`)      | Needs a person to sign in in a browser. Claude cloud sessions don't support it.              |
| OIDC, like GitHub Actions uses | Claude cloud sessions don't issue an identity token that AWS could trust.                    |
| An IAM user with an access key | The key never expires. Roles Anywhere credentials expire hourly, the certificate in 90 days. |

## What the role can do

It has AWS's `ReadOnlyAccess` policy, and an explicit deny on every place a
secret can be read: S3 objects (SST keeps each stage's state in its state
bucket), Lambda configuration, SSM parameters, Secrets Manager values and
KMS decryption. The site's files are public on the website anyway.

## Use it (agent)

```bash
scripts/aws-agent.sh check            # set up, and confirm the role works
scripts/aws-agent.sh health           # CloudFront traffic and errors, certs, DNS, cost
aws --profile tbr-agent cloudfront list-distributions   # anything else, read-only
```

Both commands install the AWS CLI and `aws_signing_helper` into
`~/.local/bin` if they are missing, and refuse to run as anything but the
read-only role.

## Rotate the certificate (every 90 days)

1. An agent runs `scripts/aws-agent-cert.sh <file>`. It makes a new CA and a
   new certificate, writes the CA certificate to `infra/agent-ca.ts`, and
   writes the two environment variables to `<file>`. It deletes the CA's
   private key, so the CA can never sign another certificate.
2. Commit `infra/agent-ca.ts` in a PR, merge it, and publish a release.
3. Sean replaces `AWS_AGENT_CERT` and `AWS_AGENT_KEY` in the cloud
   environment with the values from `<file>`, then deletes the file.

To cut off agents at once, disable the `tbr-agent` trust anchor in the
IAM Roles Anywhere console.

## One-time setup (Sean)

After the first release that includes `infra/agent-readonly.ts`:

1. In Claude, open the project settings, then **Cloud environment**, then
   the gear beside this project's environment. Add four environment
   variables: `AWS_AGENT_CERT` and `AWS_AGENT_KEY` from the certificate
   file, and `AWS_AGENT_TRUST_ANCHOR_ARN` and `AWS_AGENT_PROFILE_ARN` from
   the release's deploy output (`agentTrustAnchorArn`, `agentProfileArn`).
2. Start a new agent session and ask it to run `scripts/aws-agent.sh check`.
