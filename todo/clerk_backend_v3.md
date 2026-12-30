# Clerk backend SDK v3

Tracked as `^clerk-3-upgrade`. Prepare this separately from the Workers compatibility date update.

1. Review the [Clerk Core 3 upgrade guide](https://clerk.com/docs/guides/development/upgrading/upgrade-guides/core-3) against the sign-in adapter and update its SDK dependency and lockfile.
2. Run the sign-in and token-verification tests and record the results for review.
3. Arrange a release window when Curt can verify a fresh Google sign-in and a fresh GitHub sign-in on the deployed version. Record the two outcomes in the release evidence.
