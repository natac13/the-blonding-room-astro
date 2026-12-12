#!/bin/bash
# Read-only AWS access for agents, through IAM Roles Anywhere.
# See docs/agent-aws-access.md.
#
#   scripts/aws-agent.sh check     set up, and confirm the read-only role works
#   scripts/aws-agent.sh health    site health report (every stage)
#
# Needs AWS_AGENT_CERT and AWS_AGENT_KEY from the cloud environment. Sets up
# the AWS profile `tbr-agent`, whose credentials last one hour and renew by
# themselves. For other commands: aws --profile tbr-agent ...
set -euo pipefail

APP=the-blonding-room
PROFILE=tbr-agent
REGION=us-east-1
ROLE_NAME=$APP-agent-readonly
# From the v1.1.0 production deploy's outputs (infra/agent-readonly.ts). Not
# secret. They change only if the trust anchor or profile is replaced.
TRUST_ANCHOR_ARN=${AWS_AGENT_TRUST_ANCHOR_ARN:-arn:aws:rolesanywhere:us-east-1:771992926532:trust-anchor/dc1545ad-8d61-49bc-8a8e-6ca0d59a38ed}
PROFILE_ARN=${AWS_AGENT_PROFILE_ARN:-arn:aws:rolesanywhere:us-east-1:771992926532:profile/d7f3fd24-1306-48b8-afad-8f06645e47ef}
ROLE_ARN=arn:aws:iam::771992926532:role/$ROLE_NAME
HELPER_VERSION=1.7.0
HELPER_SHA256=e932f029b73f97523c1dea2e78e9543d9e2753c387c4c46e77be8c1d9424db0f

DIR="$HOME/.config/tbr-agent"
export PATH="$HOME/.local/bin:$PATH"
export AWS_PAGER=""

aws_() { aws --profile "$PROFILE" --region "$REGION" "$@"; }

install_tools() {
  mkdir -p "$HOME/.local/bin"
  if ! command -v aws >/dev/null 2>&1; then
    echo "Installing the AWS CLI into ~/.local ..." >&2
    local tmp
    tmp=$(mktemp -d)
    curl -fsSLo "$tmp/awscliv2.zip" https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip
    unzip -q "$tmp/awscliv2.zip" -d "$tmp"
    "$tmp/aws/install" -i "$HOME/.local/aws-cli" -b "$HOME/.local/bin" >/dev/null
    rm -rf "$tmp"
  fi
  local helper="$HOME/.local/bin/aws_signing_helper"
  if [ ! -x "$helper" ]; then
    echo "Installing aws_signing_helper $HELPER_VERSION ..." >&2
    curl -fsSLo "$helper" \
      "https://rolesanywhere.amazonaws.com/releases/$HELPER_VERSION/X86_64/Linux/aws_signing_helper"
    echo "$HELPER_SHA256  $helper" | sha256sum -c --quiet -
    chmod +x "$helper"
  fi
}

# Writes the certificate and key from the environment to files, and the
# `tbr-agent` profile that trades them for one-hour credentials.
setup() {
  if [ -z "${AWS_AGENT_CERT:-}" ] || [ -z "${AWS_AGENT_KEY:-}" ]; then
    echo "AWS_AGENT_CERT and AWS_AGENT_KEY are not set in this session." >&2
    echo "Sean adds them to the cloud environment: see docs/agent-aws-access.md." >&2
    exit 1
  fi
  if [ -z "$TRUST_ANCHOR_ARN" ] || [ -z "$PROFILE_ARN" ]; then
    echo "The trust anchor and profile ARNs are not set. They come from the" >&2
    echo "production deploy's outputs: see docs/agent-aws-access.md." >&2
    exit 1
  fi
  install_tools
  mkdir -p "$DIR"
  chmod 700 "$DIR"
  (
    umask 077
    base64 -d <<<"$AWS_AGENT_CERT" >"$DIR/cert.pem"
    base64 -d <<<"$AWS_AGENT_KEY" >"$DIR/key.pem"
  )
  aws configure set credential_process \
    "$HOME/.local/bin/aws_signing_helper credential-process --certificate $DIR/cert.pem --private-key $DIR/key.pem --trust-anchor-arn $TRUST_ANCHOR_ARN --profile-arn $PROFILE_ARN --role-arn $ROLE_ARN" \
    --profile "$PROFILE"
  aws configure set region "$REGION" --profile "$PROFILE"
}

# Refuses to run as anything but the read-only role.
check_identity() {
  setup
  local arn
  arn=$(aws_ sts get-caller-identity --query Arn --output text)
  if [[ "$arn" != *":assumed-role/$ROLE_NAME/"* ]]; then
    echo "Refused: running as $arn, not $ROLE_NAME." >&2
    exit 1
  fi
  echo "$arn" >&2
}

# Indents a section's lines, or prints "none". Failures still stop the script.
show() {
  if [ -n "$1" ]; then sed 's/^/  /' <<<"$1"; else echo "  none"; fi
}

# CloudFront metrics live in us-east-1 under Region=Global.
cf_stat() {
  aws_ cloudwatch get-metric-statistics --namespace AWS/CloudFront --metric-name "$2" \
    --dimensions Name=DistributionId,Value="$1" Name=Region,Value=Global \
    --start-time "$3" --end-time "$4" --period 86400 --statistics "$5" \
    --query "Datapoints[0].$5" --output text
}

cmd_health() {
  local now start end
  now=$(date -u +%s)
  start=$(date -u -d "@$((now - 24 * 3600))" +%Y-%m-%dT%H:%M:%SZ)
  end=$(date -u -d "@$now" +%Y-%m-%dT%H:%M:%SZ)
  check_identity

  echo "== Alarms in ALARM state"
  show "$(aws_ cloudwatch describe-alarms --state-value ALARM \
    --query 'MetricAlarms[].[AlarmName,StateUpdatedTimestamp,StateReason]' --output text)"

  echo "== CloudFront, last 24h (requests, 4xx %, 5xx %)"
  local dists id aliases status
  dists=$(aws_ cloudfront list-distributions \
    --query 'DistributionList.Items[].[Id,Status,join(`,`, Aliases.Items || `[]`)]' --output text)
  if [ -z "$dists" ]; then
    echo "  no distributions found"
  else
    while read -r id status aliases; do
      printf '  %-15s %-10s %-45s req %8s  4xx %6s  5xx %6s\n' "$id" "$status" "${aliases:--}" \
        "$(cf_stat "$id" Requests "$start" "$end" Sum)" \
        "$(cf_stat "$id" 4xxErrorRate "$start" "$end" Average)" \
        "$(cf_stat "$id" 5xxErrorRate "$start" "$end" Average)"
    done <<<"$dists"
  fi

  echo "== TLS certificates (ACM, us-east-1)"
  local arns
  arns=$(aws_ acm list-certificates --query 'CertificateSummaryList[].CertificateArn' --output text | tr '\t' '\n')
  if [ -z "$arns" ]; then
    echo "  none"
  else
    local arn
    while read -r arn; do
      aws_ acm describe-certificate --certificate-arn "$arn" \
        --query 'Certificate.[DomainName,Status,NotAfter,length(InUseBy)]' --output text |
        awk '{printf "  %-40s %-8s expires %s  in use by %s\n", $1, $2, $3, $4}'
    done <<<"$arns"
  fi

  echo "== Route 53 hosted zones"
  show "$(aws_ route53 list-hosted-zones \
    --query 'HostedZones[].[Name,ResourceRecordSetCount]' --output text |
    awk '{print $1 " (" $2 " records)"}')"

  echo "== AWS cost, month to date (USD, by service)"
  local month_start today
  month_start=$(date -u +%Y-%m-01)
  today=$(date -u +%Y-%m-%d)
  if [ "$month_start" = "$today" ]; then
    echo "  first day of the month, nothing yet"
  else
    show "$(aws_ ce get-cost-and-usage --time-period Start="$month_start",End="$today" \
      --granularity MONTHLY --metrics UnblendedCost --group-by Type=DIMENSION,Key=SERVICE \
      --query 'ResultsByTime[0].Groups[].[Keys[0],Metrics.UnblendedCost.Amount]' --output text |
      awk -F'\t' '$2 >= 0.005 {printf "%-45s %8.2f\n", $1, $2; t += $2} END {printf "%-45s %8.2f\n", "Total", t}' ||
      echo "not available to this role")"
  fi

  echo "== Domain registration"
  echo "  theblondingroom.ca is registered at Grape.ca, not AWS. Check its expiry there."
}

case "${1:-}" in
  check) check_identity ;;
  health) cmd_health ;;
  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
