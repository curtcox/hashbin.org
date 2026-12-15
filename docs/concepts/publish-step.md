---
title: Publish step
summary: A publish step has a model write a summary, alt text, a translation, or a title and keywords for published content, kept as notes beside it.
links:
  uses: [hashbin:price/publish_step, hashbin:price/publish_steps_setup]
  see_also: [hashbin:concept/provenance, hashbin:concept/living-document]
---
A publisher can have a model write a **summary**, **alt text** (PNG, JPEG, WebP and GIF images up
to 700 KB), a **translation**, or a **title and keywords** for content they published.

The model runs on the publisher's own devicebasedauth.org account, through its [model broker](dba:concept/broker) and a
[provider link](dba:concept/provider-link) the publisher created there: the model usage is billed by that provider, and
devicebasedauth.org charges its broker fee. HashBin charges for each step it runs and each setup
step. Content is immutable, so steps never change it; their results are **notes** kept beside it.
