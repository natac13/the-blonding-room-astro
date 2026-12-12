import { AGENT_CA_PEM } from './agent-ca'
import { isPermanentStage } from './stage'

// Read-only AWS access for AI agents, through IAM Roles Anywhere. How agents
// use it and how the certificate is rotated: docs/agent-aws-access.md.
//
// A Claude cloud session has no AWS identity of its own (GitHub Actions has
// OIDC; cloud sessions have nothing AWS can trust, and SSO sign-in isn't
// supported there). Roles Anywhere is AWS's way to give such a workload
// short-lived credentials: the session holds a client certificate, signed by
// the CA in `agent-ca.ts`, and trades it for one-hour role credentials.
//
// The role can read everything AWS's ReadOnlyAccess covers (CloudFront,
// Route 53, ACM, S3 listings, CloudWatch, billing) and change nothing.
// Secrets are denied.
//
// IAM is account-level and dev and production share account 771992926532,
// so production owns these resources, like the GitHub OIDC provider and the
// Route 53 zone. They change on the next release, not on merge.

// The certificate's subject CN. The role trusts only this name.
const AGENT_CERT_CN = 'tbr-agent'

// Every place a secret can be read with read-only access. An explicit deny
// always wins over ReadOnlyAccess. The site has no secrets today, but SST
// keeps each stage's state (and any future `sst secret`) in its S3 bucket.
const SECRET_READS = [
  's3:GetObject',
  's3:GetObjectVersion',
  'lambda:GetFunction',
  'lambda:GetFunctionConfiguration',
  'lambda:ListFunctions',
  'lambda:ListVersionsByFunction',
  'ssm:GetParameter',
  'ssm:GetParameterHistory',
  'ssm:GetParameters',
  'ssm:GetParametersByPath',
  'secretsmanager:GetSecretValue',
  'kms:Decrypt',
]

function createAgentAccess() {
  // The CA's private key was thrown away after it signed the agent's
  // certificate, so no one can issue another one. Rotating means a new CA:
  // scripts/aws-agent-cert.sh.
  const trustAnchor = new aws.rolesanywhere.TrustAnchor('AgentTrustAnchor', {
    name: 'tbr-agent',
    enabled: true,
    source: {
      sourceType: 'CERTIFICATE_BUNDLE',
      sourceData: {
        x509CertificateData: AGENT_CA_PEM,
      },
    },
  })

  const role = new aws.iam.Role('AgentReadOnlyRole', {
    name: [$app.name, 'agent-readonly'].join('-'),
    maxSessionDuration: 3600,
    assumeRolePolicy: trustAnchor.arn.apply((trustAnchorArn) =>
      JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { Service: 'rolesanywhere.amazonaws.com' },
            Action: [
              'sts:AssumeRole',
              'sts:TagSession',
              'sts:SetSourceIdentity',
            ],
            Condition: {
              ArnEquals: { 'aws:SourceArn': trustAnchorArn },
              StringEquals: {
                'aws:PrincipalTag/x509Subject/CN': AGENT_CERT_CN,
              },
            },
          },
        ],
      }),
    ),
  })

  new aws.iam.RolePolicyAttachment('AgentReadOnlyAccess', {
    role: role.name,
    policyArn: 'arn:aws:iam::aws:policy/ReadOnlyAccess',
  })

  new aws.iam.RolePolicy('AgentNoSecrets', {
    role: role.name,
    policy: JSON.stringify({
      Version: '2012-10-17',
      Statement: [{ Effect: 'Deny', Action: SECRET_READS, Resource: '*' }],
    }),
  })

  const profile = new aws.rolesanywhere.Profile('AgentProfile', {
    name: 'tbr-agent',
    enabled: true,
    roleArns: [role.arn],
    durationSeconds: 3600,
  })

  // scripts/aws-agent.sh needs these ARNs. The deploy prints them; they are
  // not secret.
  return {
    agentTrustAnchorArn: trustAnchor.arn,
    agentProfileArn: profile.arn,
    agentRoleArn: role.arn,
  }
}

export const outputs = isPermanentStage ? createAgentAccess() : {}
