# Alias examples

The live examples of the [alias guide](https://hashbin.org/docs/aliases).

| File | Where it is live |
|------|------------------|
| `home-v1.html`, then `home.html` | [@example-home](https://256t.us/@example-home): claimed with the first, repointed to the second, so its history shows a change |
| `todo.html` | [@example-todo](https://256t.us/@example-todo): the landing page |
| `todo-app/index.html` | [todo.hashbin.page](https://todo.hashbin.page/), and its source by CID from the landing page |
| `for-sale.html` | [@example-for-sale](https://256t.us/@example-for-sale), listed at $1,000 |

`src/docs-aliases.test.js` checks that the guide shows `home.html` and the app exactly, and that
the landing page links to this version of the app.

After changing a file, copy it into the guide, then publish it and repoint its name
([commands](../../docs/publishing-from-the-command-line.md#global-aliases)):

```sh
node scripts/publish.mjs publish examples/aliases/home.html
node scripts/publish.mjs alias point example-home <cid>
gh workflow run deploy-owned-apps.yml -f app=todo     # after changing the app
```

A changed app has a new CID: publish it too, and put the CID in `todo.html`.

The names were claimed for one year. Renew the names and extend the files before they run out.
