---
title: Living document
summary: A living document is a page a model rewrites from fresh data on a schedule, each run published as a new version behind one personal alias.
links:
  uses: [hashbin:price/living_run, hashbin:price/living_setup]
  see_also: [hashbin:concept/alias, hashbin:concept/import, cronly:concept/job, subetha:concept/subscription]
---
You write a template once. Each run reads its data file (if any) through an
[import](hashbin:concept/import) source, has the model you chose rewrite the page, publishes the
result as a new content-addressed version and points one of your personal
[aliases](hashbin:concept/alias) at it. The alias always shows the latest version and every
earlier version stays where it was.

Creating one answers a [cronly job](cronly:concept/job) that runs it on a daily
[schedule](cronly:concept/schedule). Each new version's `content.published` event names its alias,
so a [subetha subscription](subetha:concept/subscription) can tell readers when the page changes.
