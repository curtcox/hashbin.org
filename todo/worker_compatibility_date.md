# Update the Workers compatibility date

Tracked as `^compat-date-update`. Curt approved preparing and testing 2026-10-28, the date already set for run-origin.

1. Review the [Cloudflare compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) that become defaults between 2024-12-01 and 2026-10-28. Check them against the main Worker and `workers/256t-content`.
2. Update the two Workers' production and local Wrangler files together. Keep the compatibility date change isolated so it can be reviewed on its own.
3. Run both Workers' normal checks and capture evidence that the affected runtime behavior works on the new date. Record the results for release review.
