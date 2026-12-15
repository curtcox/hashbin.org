---
title: Living document
summary: A living document is a page a model rewrites from fresh data on a schedule, each run published as a new version behind one personal alias.
links:
  uses: [hashbin:price/living_run, hashbin:price/living_setup]
  see_also: [hashbin:concept/alias, hashbin:concept/import]
---
You write a template once. Each run reads its data file (if any) through an
[import](hashbin:concept/import) source, has the model you chose rewrite the page, publishes the
result as a new content-addressed version and points one of your personal
[aliases](hashbin:concept/alias) at it. The alias always shows the latest version and every
earlier version stays where it was.
