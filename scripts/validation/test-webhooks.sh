#!/bin/bash
# Webhook Endpoint Tests (HOOK-*)
# Tests webhook endpoints (signature validation only)

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/lib/reporting.sh"
source "$SCRIPT_DIR/lib/http-client.sh"
source "$SCRIPT_DIR/lib/assertions.sh"

# Configuration
TARGET_URL="${TARGET_URL:-https://hashbin.org}"
VERBOSE="${VERBOSE:-false}"

init_test_suite "Webhook Endpoint Tests"

log_section "Clerk Webhook Tests"

# HOOK-001: Unsigned Clerk Webhook Refused
log_info "Testing Clerk webhook without a signature..."
http_post "$TARGET_URL/api/webhooks/clerk" \
  '{"type":"test"}' \
  "Content-Type: application/json"
if [ "$HTTP_STATUS" = "401" ] && echo "$HTTP_BODY" | grep -qi "signature"; then
  log_pass "HOOK-001" "Unsigned Clerk Webhook Refused" "Rejects requests without signature"
else
  log_fail "HOOK-001" "Unsigned Clerk Webhook Refused" "Expected 401 with a signature error, got HTTP $HTTP_STATUS"
fi

# HOOK-002: Invalid Clerk Signature Refused
log_info "Testing Clerk webhook with an invalid signature..."
http_post "$TARGET_URL/api/webhooks/clerk" \
  '{"type":"test"}' \
  "Content-Type: application/json" \
  "svix-id: msg_validation" \
  "svix-timestamp: 123456" \
  "svix-signature: v1,invalid_signature"
if [ "$HTTP_STATUS" = "401" ] && echo "$HTTP_BODY" | grep -qi "signature"; then
  log_pass "HOOK-002" "Invalid Clerk Signature Refused" "Rejects invalid signature"
else
  log_fail "HOOK-002" "Invalid Clerk Signature Refused" "Expected 401 with a signature error, got HTTP $HTTP_STATUS"
fi

# HOOK-003: Clerk Webhook Accepts POST Only
log_info "Testing Clerk webhook with GET method..."
http_get "$TARGET_URL/api/webhooks/clerk"
if [ "$HTTP_STATUS" = "405" ] || [ "$HTTP_STATUS" = "404" ]; then
  log_pass "HOOK-003" "Clerk Webhook Accepts POST Only" "Rejects GET requests"
else
  log_fail "HOOK-003" "Clerk Webhook Accepts POST Only" "Expected 405/404, got HTTP $HTTP_STATUS"
fi

log_section "devicebasedauth.org Webhook Tests"

# HOOK-004: Unsigned DBA Event Refused (revocations must be signed by the issuer)
log_info "Testing DBA event webhook with an unsigned event..."
http_post "$TARGET_URL/api/dba/events" \
  '{"type":"test"}' \
  "Content-Type: application/json"
if [ "$HTTP_STATUS" = "400" ] && echo "$HTTP_BODY" | grep -q "invalid_event"; then
  log_pass "HOOK-004" "Unsigned DBA Event Refused" "Rejects events that are not signed"
else
  log_fail "HOOK-004" "Unsigned DBA Event Refused" "Expected 400 invalid_event, got HTTP $HTTP_STATUS"
fi

# Print summary
print_test_summary

# Exit with appropriate code
exit_with_results
