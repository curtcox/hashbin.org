#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/common.sh"

# Donations moved to tally. Every legacy shape must consistently refuse, without charging.
for donation_path in /api/donate/cid/invalid_cid_xyz /api/donate/cid/AAAAAAACb2s; do
  for donation_body in '{}' '{"amount_cents":100}' '{"amount_cents":-1}'; do
    response=$(http_post "$donation_path" "$donation_body" "$AUTH_HEADER")
    assert_status "$(get_status "$response")" 410 "Donation route is retired: $donation_path"
    body=$(get_body "$response")
    assert_contains "$body" deposits_moved 'Retired donation has a typed migration error'
    assert_contains "$body" topup_url 'Retired donation links to tally'
  done
done
print_summary "Retired Donation Tests"
