# 🤝 Contributing

## 🧪 Try a mod locally

```sh
claude --plugin-dir mods/<name>
```

## ✅ Check it

```sh
claude plugin validate mods/<name>
claude plugin test mods/<name>
```

💡 `claude plugin test` may refuse to run inside a Claude Code session. If it does, run it with `CLAUDE_CONFIG_DIR` set to another config dir.

```sh
CLAUDE_CONFIG_DIR=$(mktemp -d) claude plugin test mods/<name>
```

Then run the repo tests from the repo root:

```sh
node --test test/*.test.mjs
cd cli && node --test
```

## 📦 Add a mod

- 📁 Put it in `mods/<name>/`
- 🧾 Add an entry to `.claude-plugin/marketplace.json`
- 📋 Add a short line to the README, and a row and notes to `docs/mods.md`
- 🌐 Add a site page at `site/mods/<name>/index.html`, with the version in its chip and its JSON-LD
- 🗂️ Add a row and a JSON-LD entry to `site/index.html`, and bump the "All N mods" and "See all N mods" counts across the site pages
- 🗺️ Add the page to `site/sitemap.xml`, and a line to `site/llms.txt`
- 📸 Add a screenshot to `images/` (and `site/images/` for the site page)
- 📏 A band mod (tagged `band`) copies `shared/bands.ts` to `mods/<name>/hooks/bands.ts`. The repo tests check this
- 🎨 A theme mod (tagged `theme`) copies the files in `shared/theme/` into its `hooks/` and `tests/` folders, and writes only its own `hooks/look.ts` and `hooks/scene/`. `test/themes.test.mjs` lists where each copy goes and checks them
- 🔐 The git guards (rulebook-guard, secret-guard) read quotes with `shared/quotes.ts`, copied to each one's `hooks/quotes.ts`. Change it there and copy it over: `test/quotes.test.mjs` checks the copies
- 🆕 A mod that needs a newer Claude Code than CI's pinned minimum puts that version in `mods/<name>/.claude-code-version` (one line, like `2.1.325`), and CI checks it with that version

## 🔢 Change a mod

Bump its version in its `plugin.json`, in `.claude-plugin/marketplace.json` and on its site page (chip and JSON-LD).

Gotchas: [docs/mods.md](docs/mods.md#-gotchas).

## 🏷️ Keep it in your own repo

Rather maintain your mod yourself? Publish it in your own marketplace and open a PR that adds both a row to [docs/community.md](docs/community.md) and an entry to `community.json`. `test/community.test.mjs` checks the fields and that the two lists match.

## 🚀 Releasing the CLI

Bump `cli/package.json`'s version in a PR. When it merges to main, CI publishes it to npm. A version npm already has is skipped.
