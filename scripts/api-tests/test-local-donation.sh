#!/usr/bin/env bash
set -euo pipefail

# Deposits and donations ended when money moved to tally (STATUS S8, L24): both routes say so.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/common.sh"

echo "============================================"
echo "Donation Tests"
echo "============================================"
echo ""

DONOR_AUTH="Authorization: LocalDev donor_user_$$"

# DN-001: Donations are gone
response=$(http_post "/api/donate/cid/AAAAAAAA" '{"amount_cents":500}' "$DONOR_AUTH")
assert_status "$(get_status "$response")" "410" "DN-001: Donations are gone"
body=$(get_body "$response")
assert_contains "$body" "deposits_moved" "DN-001: Error is deposits_moved"
assert_json_field "$body" "topup_url" "DN-001: Says where to add money"

# DN-002: Donations are gone for anonymous callers too
response=$(http_post "/api/donate/cid/AAAAAAAA" '{"amount_cents":500}')
assert_status "$(get_status "$response")" "410" "DN-002: Anonymous donations are gone"

# DN-003: Card deposits are gone
response=$(http_post "/api/balance/deposit" '{"amount_cents":500}' "$DONOR_AUTH")
assert_status "$(get_status "$response")" "410" "DN-003: Card deposits are gone"
assert_json_field "$(get_body "$response")" "topup_url" "DN-003: Says where to add money"

print_summary "Donation Tests"
exit $?
