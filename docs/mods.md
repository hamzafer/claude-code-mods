# 📖 The mods in detail

- 🎥 Videos and screenshots: [demo.md](demo.md)
- 🏠 Overview: [README](../README.md)

## 📋 All mods

### 👀 See what's happening

| | Mod | What it does | Command |
| --- | --- | --- | --- |
| 🛰️ | **mission-control** | Live map of agents, tool calls and the code they touch | `/mission` |
| 📊 | **context-bar** | Your context window as one stacked bar, a color per category, with token counts and where it compacts | `/context-bar` |
| 🌦️ | **token-weather** | Context fill from Clear to Compact soon, plus a prompt-cache countdown | |
| ⏱️ | **cache-clock** | A prompt-cache line under your status line, from Claude Code's own figures: time left, hit rate and misses, and the tokens your next message re-caches once it goes cold. Needs Node and Claude Code 2.1.287+ | `/cache-clock setup` |
| 📍 | **where-am-i** | Goal, doing now, waiting on you, next step | `/where` |
| ➡️ | **next-steps** | 2 or 3 likely next prompts after each turn, one key to draft one. `language` sets their language, `layout: rows` keeps one per row | `1` `2` `3`, `0` hides |
| 💰 | **usage-meter** | 5-hour and 7-day plan usage, the reset countdown and the session's cost | |
| 🔥 | **heatmap** | A GitHub-style grid of your Claude Code time, with your streak, peak hours and top projects | `/heatmap` |
| 💳 | **openai-balance** | Your OpenAI API credit: an estimated balance with a gauge, today's spend, where the money mostly went, and the last call. Needs an OpenAI organization Admin key | `/openai-balance` |
| 🪙 | **openrouter-balance** | Your OpenRouter credit: the real balance with a gauge, today's spend and the model the money mostly went to. A regular API key shows the balance too when OpenRouter allows it, plus its own spend and limit | `/openrouter-balance` |
| 📡 | **agent-radar** | One live line per running subagent (with its model), background shell or agent CLI | `/radar` |
| 🔍 | **review-watch** | One live line per running code review (Codex or a review subagent) with the model, target, elapsed time and Codex's latest output. A toast lists the findings when it ends | |
| 🌐 | **browser-lanes** | Whether this session has a browser, and who holds it | `/browser` |
| 🕌 | **prayer-times** | The current prayer and how long is left, the next one, and zawal. Computed on your computer, Hanafi or standard Asr | `/prayers` |
| 🎬 | **replay-theater** | Steps through the last turn's edits, one diff at a time | `/replay` |
| 📝 | **md-preview** | Renders the Markdown files Claude edits like GitHub does, with before and after side by side. Needs Chrome and a terminal that shows images | `/md` |

### 🛡️ Guard your repo

| | Mod | What it does | Command |
| --- | --- | --- | --- |
| 💥 | **blast-radius** | Holds `rm -r` (and PowerShell's `Remove-Item -Recurse`), force pushes and migrations, shows what they'd delete, cancels after 60 s with no answer | |
| 🔑 | **secret-guard** | Hides API keys and tokens in tool output before Claude reads them, and asks before a write, commit or push adds one. Uses gitleaks when installed | `/secret-guard` |

### 💸 Spend less

| | Mod | What it does | Command |
| --- | --- | --- | --- |
| 🔀 | **switchboard** | Picks the model for each subagent that doesn't name one, with [OpenAI's Decisions API](https://developers.openai.com/api/docs/guides/decisions) or [Jev](https://docs.typesafe.ai), from its short label only. Shows what every subagent cost | `/route` |

### 🔧 My setup (fork and adapt)

These are built around my own tools and rules. Fork them and change the rules to yours.

| | Mod | What it does | Command |
| --- | --- | --- | --- |
| 👀 | **glance** | One line with what needs you: next meeting, PRs, Linear issues, Slack DMs. Needs `gh` and the Google Calendar, Linear and Slack connectors | `/glance` |
| 🚦 | **merge-gate** | Holds `gh pr merge` until CI is green and Codex reviewed once. Needs `gh` and the Codex CLI. Reviews run on one fixed model; change it to yours | `/gate` |
| 📏 | **rulebook-guard** | Enforces my writing and git rules: rewrites em dashes, asks before `--amend`, unformatted pushes, emails and phone numbers in notes | |
| 💾 | **session-saver** | Saves where you left off, shows it on resume. Needs [unpause](https://github.com/hamzafer/unpause) | `/park [note]` |

### 🎮 For fun (opt-in)

| | Mod | What it does | Command |
| --- | --- | --- | --- |
| 📱 | **reels** | YouTube Shorts while Claude works, pauses when it's done | `/reels` |
| 🐍 | **snake** | Snake while Claude works | `/snake` |
| 🎵 | **now-playing** | What Spotify is playing, with a progress bar, the lyric being sung, and ⏮ ⏸ ⏭ buttons. Needs macOS and the Spotify app | `/music` |

### 🎨 Themes (Desktop app)

Themes change how the Desktop app's Code tab looks. They apply as soon as they're installed. Turn on one theme at a time: each one sets the whole look, so with two the one that loads last wins.

| | Mod | What it does | Command |
| --- | --- | --- | --- |
| 🦇 | **gotham-night** | A Gotham theme for the Desktop app: searchlights sweep while Claude works, and the signal lights with a burst of bats when it needs you. Desktop app only | |
| 🟩 | **matrix-mode** | A Matrix theme for the Claude Code Desktop app: green code rains while Claude works, and when it needs you the rain slows and parts for a waiting cursor. Desktop app only | |
| 💠 | **stark-lab** | A JARVIS theme for the Claude Code Desktop app: a holographic workshop with a spinning arc reactor while Claude works, and when it needs you the reactor locks and flares gold. Desktop app only | |
| 🪐 | **interstellar** | An Interstellar theme for the Claude Code Desktop app: a black hole turns while Claude works, and when it needs you a ship holds station and hails you with its beacon. Desktop app only | |
| 🍥 | **akatsuki-night** | An Akatsuki theme for the Claude Code Desktop app: red clouds drift past a blood moon whose eye slowly turns, crows resting on a shrine gate. Desktop app only | |

## 🧭 How they behave

### 📏 Lines above the prompt

Most mods add a live line above the Claude Code prompt, like extra status lines.

![Several Claude Code mods stacked as live lines above the prompt](../images/bands.png)

- context-bar, token-weather, usage-meter, openai-balance, openrouter-balance, where-am-i, next-steps, agent-radar, review-watch, prayer-times, browser-lanes, merge-gate, glance, session-saver, now-playing, mission-control, switchboard and blast-radius each add one
- They stack
- Each hides when it has nothing to show

To order them, run `npx claude-code-mods@latest` and press `o` in the checklist. Move the cursor with up/down or `j`/`k`, move a band with Shift+up/down or `K`/`J`, and press Enter to save. Esc goes back without saving. The order goes to `<config dir>/claude-code-mods/bands.json`, where the config dir is `CLAUDE_CONFIG_DIR` or `~/.claude` (on Windows, `%USERPROFILE%\.claude`). Restart Claude Code to apply it. Bands not in the file sit on top.

### 🙋 Guards ask before they block

- blast-radius, secret-guard, rulebook-guard and merge-gate stop a tool call and ask you
- **Saying no** (Cancel, Block it, Hold) refuses the call, and Claude gets the reason
- **Saying yes** (Proceed, Allow once, Merge anyway) runs it as written
- In auto mode the session waits for your answer, except blast-radius, which cancels on its own after a timeout (below)

## 🧩 Notes per mod

### 🛰️ mission-control

Shows every Claude Code subagent, tool call and touched file in a live pane.

![mission-control: Claude Code subagents and a code map of the files they edit](../images/mission-control.gif)

- Press `w` for Who, `c` for Code and `q` to close
- `/mission code` opens straight to the code map, `/mission who` to the agents
- Headless Chrome draws the code map as an image, in a throwaway profile. It uses the first of `/Applications/Google Chrome.app` (macOS), `google-chrome-stable`, `google-chrome`, `chromium-browser` or `chromium` in `/usr/bin` (Linux)
- The Code view runs on macOS and Linux and needs a terminal that shows images (Ghostty, kitty, iTerm2)
- On Windows and under WSL, whose terminals show no images, the Code view draws the map as a tree of lines, each file under the files that import it, and `b` opens the drawn map in your browser, which follows each change. Under WSL the page is written to `$TMPDIR` (or `/tmp`) and handed to the Windows browser through `wslpath -w`, so `wslpath` and `explorer.exe` both need to be on the PATH
- A file glows blue while Claude reads it, orange while it edits it, and turns green with a check once changed
- One Haiku call after each turn writes the line under each changed file
- The Who view works everywhere

On Windows and under WSL, the Code view is a tree of lines:

![mission-control on Windows and WSL: the code map as a tree, each file under the files that import it](../images/mission-control-tree.png)

### 📊 context-bar

Shows what fills the Claude Code context window, as one stacked bar.

![context-bar: Claude Code context window usage as a stacked bar with a legend](../images/context-bar.png)

- One bar the width of the band, split by what fills the window: system prompt, tools, MCP tools, memory files, skills, messages, then free space and the compaction buffer. Each used category gets its own color, messages in orange. Free space is a thin gray line (`─`), and the compaction buffer is hatched (`░`)
- The header shows the tokens in use, the window, where auto-compaction runs (`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` included), and the percent. The percent turns yellow at 70% of the compaction point and red at 90%
- The legend lists each category's tokens and share of the window. Tool schemas loaded on demand are left out, as `/context` leaves them out of its grid
- It refreshes after each of the main agent's turns, after a compaction and after a `/clear`, from the same breakdown `/context` draws, estimated locally (no extra API calls)
- `/context-bar` hides or shows it. The choice is kept across sessions
- Pairs with token-weather: that one tracks the trend and the cache, this one shows what the tokens are

### 🌦️ token-weather

Shows how full the Claude Code context window is, and how long the prompt cache stays warm.

- Levels go by percent of the window auto-compact measures: the model's, or a smaller `autoCompactWindow`. A 1M window stays Clear until 250k tokens
- `❄ cache 4:15` estimates how long the prompt cache stays warm. It counts down from the end of the last model request. Every request restarts it, including tool steps
- Send a prompt before it hits zero and the cached prefix is reused, billed at the cache-read rate
- The countdown is an estimate from timing, not read from the API. A model switch or /compact starts a fresh cache
- Shows after the first request, hides again after /clear, and is the first part dropped on a narrow terminal
- Plain while more than a minute is left, yellow under a minute, `cache cold since 14:05` in dim red at zero (the cache has probably expired). The time is when it went cold, in your local 24-hour time. On a tight line it drops to `cache cold`
- Reads the cache lifetime from the last response's usage in the session transcript, after each turn. 1-hour cache writes mean `1h`. 5-minute writes mean `5m`. A pure cache hit keeps the last value. Before the first reading it uses the last session's value, or `5m`
- Set `cacheTtl` to `5m` or `1h` to override (default `auto`). Change it in `/config`, or in `settings.json` under `pluginConfigs["token-weather"].options`
- With cache-clock set up, this countdown hides, since cache-clock shows Claude Code's exact figures

### ⏱️ cache-clock

Adds a prompt-cache line under your Claude Code status line, from the cache figures Claude Code itself sends to the status line.

![cache-clock: prompt-cache time left, hit rate and misses under the Claude Code status line](../images/cache-clock.png)

```text
cache ● 1h ███████░░░ 38m left · hit 91% · misses 0
cache ● 5m ██░░░░░░░░ 53s left · hit 36% · misses 1
cache ○ cold · next message re-caches 82k tokens · ttl expired 5m
```

- Every message resends the whole conversation. While the cache is warm, the part already sent is read from cache: faster, and lighter on your usage limits. Once it goes cold, the next message processes all of it again
- Green while warm, with a bar and the time left. Yellow under 20% of the lifetime. Red once cold, with how many tokens the next message re-caches, and the last miss's cause when Claude Code knows it
- `hit` is the share of input tokens read from cache this session. `misses` counts requests that re-processed what the cache already held
- Shows nothing until Claude Code's first reply, and skips any figure your version doesn't send
- `/cache-clock setup` keeps the status line you have and puts the cache line under it. With no status line, the cache line becomes it. `/cache-clock remove` puts your settings back as they were (if you changed the status line by hand since, it leaves yours alone). `/cache-clock` alone says whether it's on
- Plugins can't add a status line on their own, so setup points `statusLine` at a small Node script in your Claude config folder (`cache-clock/`), which runs your status line first. It also sets `refreshInterval` to 30 seconds so the countdown keeps moving
- Setup writes to the settings file your status line comes from, and keeps each file's original separately, so the user settings and several projects can each have it. A project's shared `.claude/settings.json` gets an override in `.claude/settings.local.json` instead. A status line from managed settings is left alone
- Needs Node on your PATH (setup warns if it is missing) and Claude Code 2.1.287+

### 📍 where-am-i

Shows the session goal, what Claude Code is doing now and what waits on you.

![where-am-i: goal, current step and next step above the Claude Code prompt](../images/where-am-i.png)

- Makes one Haiku call after each turn to write the summary
- `/where` gives a few bullets instead
- A Bash call with no description shows as its program (`running git push`), never the whole command line, so a token in it stays off the screen and out of the summary

### ➡️ next-steps

Suggests the prompts you'd likely send Claude Code next.

![next-steps: three numbered next prompts above the Claude Code prompt](../images/next-steps.png)

- After each turn, shows 2 or 3 short prompts you'd likely send next, like `next:  1 run the tests you just wrote  ·  2 open a draft PR  ·  0 dismiss`
- **Keys** (only while the prompt is empty): `1`, `2` or `3` puts that prompt in the box as a draft. Edit it or press Enter, nothing sends on its own. `0` hides the list
- Digits typed after other text, and pasted ones, go in as usual. To start a prompt with a digit while the list shows, press `0` first
- Hidden while Claude works or a survey is open
- The list clears when you send a prompt (slash commands too) or a new turn starts
- Makes one Haiku call after each turn. Skips it for short replies, and for a turn that ends while background agents still run
- where-am-i drops its own "next" part while the list shows, and restores it when the list clears
- Set `language` to get the suggestions in another language (e.g. `Korean`). Empty, the default, keeps English. File names, commands and code identifiers stay as they are, so a drafted prompt is still pasteable. Change it in `/config`, or in `settings.json` under `pluginConfigs["next-steps"].options`
- Set `layout` to `rows` to show one suggestion per row however wide the terminal is. `auto`, the default, puts the list on one row when it fits the band and one per row otherwise. A band too short for one per row still gets the one row, as with `auto`. Change it in `/config` or under the same `options`

### 💰 usage-meter

Shows your Claude Code plan usage and session cost.

![usage-meter: five-hour and weekly Claude usage with reset times above the Claude Code prompt](../images/usage-meter.png)

- One line: your plan's 5-hour and 7-day usage as small bars, when the 5-hour window resets, and what the session has cost
- Reads the same figures as the status line and updates as your usage changes
- A window past its reset time hides until the next reading
- Green under 75%, yellow from 75%, red from 90%, plus one toast per window each time it passes 90%
- Without a subscription it shows only the cost
- Narrow terminals drop the 7d part first, then the cost

### 🔥 heatmap

A GitHub-style grid of your Claude Code time, one square per day.

![heatmap: a year of Claude Code activity as orange squares, with a 25-day streak, peak hours and top projects](../images/heatmap.png)

- `/heatmap` opens the pane. Each square is one day of **active minutes**: the time between messages, where a pause over 5 minutes adds nothing. A pause over midnight is split between the two days
- Four levels, in two sizes and a ramp of Claude orange: under 15 minutes, under an hour, under 3 hours, 3 hours and more
- The ramp follows your theme: brighter is busier on a dark theme, darker on a light one. With the Auto theme the background is unknown, so every level has the same lightness and only the color strengthens, from near gray to full orange
- Shows as many weeks as fit the pane, up to a year, ending today
- Under the grid: your current and best streak, active hours and sessions, your busiest weekday and hour, and your top 3 projects
- `p` switches between all projects and this repo. Click the grid, then the arrow keys move a day cursor that shows that day's time, sessions and top project. `q` closes
- Any activity keeps a streak going, counted on your local calendar. A toast when a streak reaches 7, 30 or 100 days
- **Its own history:** Claude Code deletes session logs after 30 days by default (`cleanupPeriodDays`). heatmap reads them once to fill in the past, then keeps one small line per day per project in `<config dir>/heatmap/days.jsonl` (the config dir is `CLAUDE_CONFIG_DIR` or `~/.claude`), so the grid keeps growing after the logs are gone
- A resumed session copies its earlier messages into a new log; those count once. Two sessions running at the same time both count, so a busy day can add up to more than the hours on the clock
- Everything stays on your computer. It reads only the message times and the project folder from the logs, with `grep`

### 💳 openai-balance

Shows your OpenAI API credit above the Claude Code prompt.

![openai-balance: estimated OpenAI API credit with a gauge, today's spend and the last call's model above the Claude Code prompt](../images/openai-balance.png)

- One line: an estimated balance with a gauge, today's spend, and the model and time of the newest call. When today's money mostly went somewhere else (like Decisions calls, which the Usage API doesn't list), it adds "mostly <model>"
- Key names are in `/openai-balance`, not the line
- **The balance is an estimate.** OpenAI has no balance API. Set the balance from your Billing page with `/openai-balance 25.00`; the mod subtracts the spend the Costs API reports since then. Set it again after a top-up
- Green from $5, yellow under $5, red under $2
- `/openai-balance` shows the breakdown: today, this month, last 30 days, spend by line item, tokens by model and by key, and the last call
- **Key:** an organization Admin key (read-only is enough). From the key in `/config`, else `OPENAI_ADMIN_KEY`, else the macOS Keychain item `openai-admin-key`. Kept in memory only
- Calls to the Decisions API show as spend (`gpt-6-luna`) without a key or time: OpenAI's Usage API has no Decisions data yet. The mod keeps asking, so they fill in once it does
- "Today" is the UTC day, as OpenAI's billing counts it
- Refreshes every 10 minutes and after each turn; a minute after a failure. A failed refresh keeps the last numbers, marked offline

### 🪙 openrouter-balance

Shows your OpenRouter credit above the Claude Code prompt.

![openrouter-balance: OpenRouter credit with a gauge and today's spend above the Claude Code prompt](../images/openrouter-balance.png)

- One line: the balance with a gauge, today's spend, and the model the last 30 days' money mostly went to
- **The balance is real**, not an estimate: OpenRouter's `/credits` reports credits bought and used. OpenRouter documents it for a **management key** (openrouter.ai → Settings → Management keys), which can't make model calls, so it's safe to keep around
- **A regular API key** works too. It shows the account balance when OpenRouter answers `/credits` for it, and else its own spend today and this month and what its limit leaves. Spend by model needs a management key. When the key's own limit would run out before the account's credit, the line shows the key limit
- Green from $5, yellow under $5, red under $2
- `/openrouter-balance` shows the breakdown: balance, today, yesterday, last 30 days, and spend, requests and tokens by model. With a regular key: today, this week, this month, all time, its limit and budget
- "Today" is the UTC day. OpenRouter reports spend by model for completed days only, so today with a management key is the usage now minus where it stood when the mod first saw the day. A day first seen later than 00:15 UTC shows "since HH:MM" (your local time) instead of "today"
- **Key:** from the key in `/config`, else `OPENROUTER_MANAGEMENT_KEY`, else `OPENROUTER_API_KEY`, else the macOS Keychain item `openrouter-key`. Kept in memory only
- Refreshes every 5 minutes and after each turn; a minute after a failure. A failed refresh keeps the last numbers, marked offline

### 📡 agent-radar

Shows one live line per running Claude Code subagent, background shell or agent CLI.

![agent-radar: a running subagent and two background shells with their latest output above the Claude Code prompt](../images/agent-radar.png)

- A subagent's line names the model it runs on, like `sweep runner (Sonnet 5.5)`
- A finished agent shows a check for 30 seconds, then its line goes away
- A toast says when each one finishes
- A Bash call shows as its description or its program (`running curl`), never the whole command line: in the band and in the `/radar` pane
- `/radar` lists every agent this session
- A background Bash command (`run_in_background`, or one moved to the background with Ctrl+B) gets a line too, tagged `sh`; one that runs `codex exec`, `opencode run` and the like is labeled with that agent and model. It ends when Claude Code closes its output file, found by `lsof` every 5 seconds (on Linux without `lsof`, by `/proc`; an `lsof` installed mid-session is found within a minute). With neither, it stays "running"
- An agent CLI run in the foreground (`codex exec`, `grok`, `agy` and the like) gets a line while the call runs, then a check or a cross and a toast. Asking one only for `--version` or `--help` gets none, and neither does a call that was refused. Its output is in the chat, not the pane
- In the pane, `1` to `9` open that agent's messages, `b` goes back, `c` clears finished agents and `q` closes

### 🔀 switchboard

Picks the model for each Claude Code subagent that doesn't name one, and shows what every subagent cost.

![switchboard: subagents routed from opus to sonnet and haiku, with confidence and cost, above the Claude Code prompt](../images/switchboard.png)

- **A named model is kept.** When you or your CLAUDE.md name a model for a subagent ("Sonnet review", "opus agent"), switchboard leaves it alone. Only a subagent with no model named gets a pick; `inherit` counts as no model named. Turn this off with **Keep a named model** in `/config`
- **Picker** in `/config`:
  - `off` (default): picks nothing, sends nothing, and only tracks cost in `/route`
  - `openai`: asks [OpenAI's Decisions API](https://developers.openai.com/api/docs/guides/decisions) (`gpt-6-luna`, about $0.00003 a pick). Uses the OpenAI key in `/config`, else `OPENAI_API_KEY`
  - `jev`: asks [Jev](https://docs.typesafe.ai), TypeSafe's decision model (about $0.00001 a pick). A TypeSafe key calls TypeSafe directly; a Vercel AI Gateway key calls Jev through the [gateway](https://vercel.com/docs/ai-gateway/modalities/decision), served by TypeSafe only (it needs paid gateway credit). The first one set wins: the TypeSafe key in `/config`, the gateway key in `/config`, `TYPESAFE_API_KEY`, then `AI_GATEWAY_API_KEY`
- **Only the label goes out.** The picker gets the subagent's type and its 3 to 5 word label ("Free disk on GPU box"), never its task text, so code, paths, hostnames and pasted keys never leave your machine
- **Models** in `/config`: `haiku-sonnet-opus` (default) or `sonnet-opus-fable`
- **Style** in `/config`:
  - `saver` (default): the cheapest model that will do the job well
  - `quality`: the better model for anything you'll rely on (audits, extra reviews, planning, new features), the cheaper one for routine work. Tuned against one developer's own model choices: on 27 subagents where they named the model themselves, `quality` with labels only matched them 77% of the time, leaving out labels that name the model
- If there's no picker or key, or the picker doesn't answer within 4 s, nothing changes, and `/route` says why
- If the picker is less than 50% sure, it shows the pick but keeps the model
- **Mode** in `/config`: `auto` (default) switches the model, `suggest` only shows the pick. Try `suggest` for a few days first
- It leaves forks (they always run on their parent's model) and teammates alone. When no model is named and the agent type has its own, it only suggests, since a mod can't see that model
- **Gateway zero data retention** in `/config` asks the gateway not to keep the request. It's off by default, because the gateway refuses it below the Pro plan
- `/route` lists every subagent with its pick, the model it ran on and what it cost, against the same tokens on the model it would have run on, plus what the picks cost
- Costs are estimates at API prices (as of 2026-09-25), not what your plan charges. `?` means not known yet

### 🔍 review-watch

Shows the code reviews running in Claude Code, Codex or a review subagent, live.

![review-watch: a Codex review and a Claude Code review subagent running](../images/review-watch.png)

- Tracks every `codex review` shell command, in the foreground or background, the Codex plugin's `/codex:review` and `/codex:adversarial-review`, and every subagent whose description says "review"
- Each line shows the model (from `-c model=...` or `--model`, else your `~/.codex/config.toml`), the `--title` or what's under review, and the elapsed time. Codex reviews also show the last line Codex printed
- When a review ends, a toast says so. For Codex it also counts the `[P1]`/`[P2]` findings. That works when the output goes to a file (`> review.txt`) or the review runs in the background
- A finished review shows a ✅ line for 30 s, then goes away
- If it can't read a Codex review's output (an error, a killed run, a `$VAR` path), the toast has no findings count. It never guesses "no findings"
- With agent-radar on too, a review subagent gets a toast from each mod
- Needs `ps` and `tail` (macOS and Linux have both)

### 🌐 browser-lanes

Gives each Claude Code session its own Playwright browser and shows who holds it.

- **Setup:** run the Playwright MCP server with `--isolated`
- Without it, every session shares one Chrome profile and the second one gets "Browser is already in use"

```sh
claude mcp add playwright --scope user -- npx @playwright/mcp@latest --isolated
```

- `/browser clean` lists the browsers other sessions left open and closes the ones you pick
- It closes Chrome only, never a Claude session
- When a browser call fails with "already in use", it offers to close the blocking browser and retries
- The session's own browser closes when the session ends
- Subagents in one session take turns. A second one's browser call waits until the first is done (closed it, finished, or idle 90 s), for up to 5 minutes
- Screenshots get the name of the agent that took them, like `login-test-03.png`

### 🚦 merge-gate

A Claude Code hook that holds `gh pr merge` until CI and a Codex review pass.

![merge-gate: a PR with its CI checks and Codex review count above the Claude Code prompt](../images/merge-gate.png)

- **Needs** `gh` and the Codex CLI
- Holds `gh pr merge` until CI is green and Codex reviewed the PR once
- If either is missing, it asks you: **Hold** or **Merge anyway**
- With no one to answer, it holds
- It checks the PR the merge names: by number, URL, branch, `-R` or `GH_REPO`. A PR it can't look up is held; variables, `xargs`, `find -exec`, `fd -x` and `parallel` are examples
- Wrappers may be named by path or spelled with quotes, a backslash or a backslash-newline (`x''args`, `g\h`). `env -S`, `doas`, `setsid`, `ionice`, `chronic`, `watch`, `eval`, `busybox` and `flock [options] <file>` count as wrappers
- A string run as a command counts too: `bash -c '...'`, `env -u X -S '...'`, `eval '...'`, `watch -n 5 '...'`, `flock <file> -c '...'`
- `gh api` with `-X PUT` on `repos/<owner>/<repo>/pulls/<n>/merge` counts as a merge of that PR
- A command that merges more than one PR is held: merge one PR per command
- A merge through `gh api graphql` is not covered
- Refuses a `codex review` that doesn't set `-c 'model="gpt-5.6-luna"'`. Reviews run on this one fixed model, so change it in `hooks/register.tsx` to yours
- Refuses a second review of the same PR
- The PR is the one checked out where the review runs. `cd <worktree> && codex review ...` counts for that worktree's PR, or its branch before it has a PR
- Refuses any `codex exec`
- The model, second-review and `codex exec` checks look only at commands the shell would run, including `bash -c '...'` and `eval`
- They ignore quoted arguments, heredocs, grep patterns and `#` comments that only mention a command
- Refuses any review while `~/.codex/config.toml` points at a local Ollama server
- A review counts when it starts, so a quota error doesn't buy a retry
- `/gate rerun` reruns the failed CI jobs

### 📏 rulebook-guard

Claude Code hooks that enforce writing and git rules.

![rulebook-guard: a Claude Code hook asks before a rule is broken](../images/rulebook-guard.png)

- Rewrites em dashes in `.md`, `.mdx`, `.markdown` and `.txt` writes, commit messages, PR text and Slack posts (code files are left alone)
- Asks before `git commit --amend`
- Asks before a `git push` with files that `ruff format` or Prettier would change
- Never runs a Prettier the repo ships in git (or anything else it tracks under `node_modules`), passes files after `--`, and ignores a `cd` out of the session's folder. It's a guardrail, not a security boundary: the repo's own Prettier config still runs, as it would for `npm test`
- Asks before an email address or phone number goes into `~/notes`, memory files, `CLAUDE.md` files or a commit
- The rules are plain code in `hooks/register.ts`, so change them to match yours

### 💥 blast-radius

A Claude Code hook that holds risky commands and shows what they would delete.

![blast-radius: Claude Code holds rm -rf and lists the files and size it would delete](../images/blast-radius.png)

- Holds `rm -r`, `git push --force` and migrations (prisma, supabase, drizzle-kit, knex, sequelize, rails, alembic, typeorm)
- Holds PowerShell's `Remove-Item -Recurse` too, and its aliases (`rm`, `ri`, `del`, `erase`, `rd`, `rmdir`), or any of them fed by `Get-ChildItem -Recurse`
- It doesn't read deletes run through another command or a string: `cmd /c rd /s`, `[IO.Directory]::Delete`, `iex` or `pwsh -c`
- Lists the files and size an `rm` would delete. It expands `~` and `$HOME`. A path with any other shell variable shows "can't preview" instead of a guess
- **Windows:** the preview runs Git for Windows' own `bash.exe` (`CLAUDE_CODE_GIT_BASH_PATH`, else Program Files or `LOCALAPPDATA`), never the `bash` on PATH, which is often WSL's launcher. Without Git Bash it says "can't preview". `~` falls back to `USERPROFILE` when `HOME` is unset
- Lists the remote commits a force push would drop
- No answer in 60 s cancels the command
- Claude gets the reason, so an auto-mode or unattended session keeps going
- The pane counts down (`auto-cancels in 42 s`). It never runs the command on its own
- Set `timeoutSeconds` to change the wait (`0` waits forever). Change it in `/config`, or in `settings.json` under `pluginConfigs["blast-radius"].options`
- Set `theme` there too, to change how the countdown looks. `plain` is the default, a line of text. `bomb`, `dynamite`, `digital` and `hourglass` draw a picture and a burning fuse, `minimal` the fuse alone. They turn yellow at 20 s and red at 5 s. A narrow pane gets a smaller picture. Outside the terminal, the themes need Claude Code 2.1.331 or newer

```
             \|/
       .------*-     ⚠ Blast Radius held a command (Deletes files)
      _|_    /|\     $ rm -rf build
   .d#####b.         delete 9 files (1.1 MB)
  d@@#######b          build/chunk-0.js
  #@#########          …
  q#########p        [Cancel] [Proceed]
   'q#####p'         @~~~~~~~~~~~~~~~~~~~~* auto-cancels in 60 s
```

- With no screen attached (a plain `claude -p` run, or an SDK host that draws nothing), it cancels at once. Nobody can answer
- One command is held at a time. A second one waits its turn, then gets its own full countdown

### 🔑 secret-guard

Keeps API keys, tokens and private keys out of Claude's context, your files and your git history.

![secret-guard: cat .env in Claude Code shows each key as hidden by secret-guard, and a commit that adds a Stripe key waits for Block it or Allow once](../images/secret-guard.png)

- **Tool output:** a key in what a tool returns (`cat .env`, `env`, a file read, an MCP answer) is swapped for `[hidden by secret-guard: GitHub token]` before Claude reads it. The key never reaches the model or the transcript. A toast says what was hidden. If the key can't be cut out cleanly (it's in an error, or in a note another hook added), the whole result is withheld and Claude reads a redacted copy
- **Writes:** a Write or Edit that adds a key asks first (Block it / Allow once). A file git ignores, like `.env`, goes through with a toast
- **The label stays a label:** a write that would bring `[hidden by secret-guard: …]` into a file is refused, so the real key isn't overwritten. An edit that only keeps a label already there is fine
- **Commits:** `git commit` scans every change since the last commit, plus the new files the same command's `git add` stages, and asks if one adds a key. A plain `git add a.ts b.md` reads only those new files, so a big build file lying around doesn't make every commit too big to check; when the paths can't be read for sure (`.`, `-A`, globs, `$vars`, escapes, `--pathspec-from-file`, a `cd` or `-C` in between, or anything in the command besides a leading `cd` and `git add`/`commit`/`push`/`status`, or a very long command), it reads every new file, as before. It follows a leading `cd` and each call's own `git -C`, so `git -C a commit && git -C b commit` checks both. Right after `git init` it checks the folder's files instead. A file marked `-diff` or `binary` in `.gitattributes` is read as text too, so the mark can't hide a key. A commit or push too big to check whole (over 4 MB, or past 200 new files, so also a commit that adds a lot of images) asks, since only part of it was read
- **Windows:** `git -C "C:\repo"`, `C:/repo` and Git Bash's `/c/repo` name a folder of their own. An unquoted `C:\repo` reaches git as `C:repo` (bash drops the backslash), so it's read the same way, and a `cd` to one, or to another drive, asks instead of guessing
- **Pushes:** `git push` scans each commit on a local branch or a detached HEAD that no remote has yet, so a key added and then deleted is still caught
- Asks and toasts name the kind of key and the file, never the key
- **Scanner:** 18 built-in rules (AWS, GitHub, GitLab, Anthropic, OpenAI, OpenRouter, Stripe, Slack, Google, npm, Hugging Face, SendGrid, JWTs, private keys, passwords in URLs, `SECRET=`/`TOKEN=`/`API_KEY=` lines). With [gitleaks](https://github.com/gitleaks/gitleaks) installed (`brew install gitleaks`), its 150+ rules run too (on tool output up to 512 KB; bigger outputs get the built-in rules). gitleaks runs on your machine from a neutral folder, so a repo's own `.gitleaks.toml` or `gitleaks:allow` comments can't switch it off. Nothing is sent anywhere, and no key is ever checked against its service
- `/secret-guard` shows the scanner in use and what it hid or held this session
- Options in `/config`: `redactOutput` (hide keys in tool output, on) and `useGitleaks` (on)
- **Limits:** a command you run yourself with `!` and a file you attach with `@` go straight to Claude. A shell command that writes a file (`sed -i`, `echo >`) isn't checked like a Write, and `sh -c "git commit"` or a git alias isn't seen as a commit. A key in a format no rule knows gets through. It's a seatbelt, not a vault: keep keys in a secret manager or a git-ignored `.env`

### 💾 session-saver

Saves where you left off in a Claude Code session and shows it on resume.

![session-saver: where you left off last time and the next step above the Claude Code prompt](../images/session-saver.png)

- **Needs** [unpause](https://github.com/hamzafer/unpause)
- Run `/park` before you close, then `unpause open <name>`
- `/park <note>` adds your own note, shown under the summary on resume
- The note shows until you type
- Untitled sessions get a name after their second turn

### 👀 glance

Shows what needs you in one line above the Claude Code prompt: meetings, PRs, issues and DMs.

![glance: the next meeting, a PR review, an issue and a Slack DM on one line above the Claude Code prompt](../images/glance.png)

- **Needs** `gh`, plus the claude.ai Google Calendar, Linear and Slack connectors. A source that's missing just stays off the line
- One item per source, the most urgent one, with "+2" for the rest:
  - 📅 the meeting on now, or the next one (skips all-day events, ones you declined, and blocks over 3 hours already running)
  - 🔀 a review asked of you, then your PR with failing CI, then one with changes requested
  - 📋 your Linear issues In Progress or In Review, last touched first
  - 💬 DMs and channel @mentions from people (no bots) in the last 2 hours. Slack's connector can't see what you've read
- Slack has no "mentions me" filter, so glance looks up your Slack user id once and searches for it. glance keeps the id in memory and reads nothing else from your profile
- On a narrow terminal it shrinks Slack first, then Linear and PRs, and the meeting last
- Fetches at start, then every 5 minutes. Connector calls cost no model tokens
- The meeting countdown moves each minute without a fetch
- A source that stops answering keeps its last answer, dimmed
- `/glance` refreshes and lists everything behind the line

### 🕌 prayer-times

Shows the current prayer, the time left and the next one in Claude Code.

![prayer-times: the current prayer and time left above the Claude Code prompt](../images/prayer-times.png)

- **Set it up:** your latitude and longitude in `/config` (prayer-times). They stay in your local settings. The times are computed on your computer from the sun's position, so nothing is sent anywhere
- In a prayer's time it shows that prayer and the time left to pray it, then the next prayer: `🕌 Asr · 1h 12m left · next Maghrib 19:08`. Under 20 minutes left turns yellow, and under 5 minutes it turns red
- Ends (Hanafi): Fajr at sunrise, Dhuhr when Asr begins, Asr at sunset, Maghrib when Isha begins, Isha at Fajr
- Red when not to pray: zawal before Dhuhr (`⛔ Zawal · no prayer for 4m`), the minutes after sunrise, and the last minutes before sunset. Before Dhuhr the line also says when zawal starts
- Settings:
  - Asr: `hanafi` (shadow twice an object's length) or `standard`
  - Fajr and Isha convention: `karachi`, `mwl`, `isna`, `egypt` or `makkah`
  - A rule for far north or south, where in summer the sun never gets low enough for Fajr or Isha
  - `adjust` to match your mosque or app to the minute, e.g. `asr+2 isha-5 fajr 1.5`. Adjusting Dhuhr moves its start, not zawal
- With no sunrise or sunset at all (polar day or night), it uses latitude 65° and marks the line as an estimate
- Daylight-saving days are handled: every time is computed as an exact moment, then shown on your clock
- Times are within a minute or two of online tables. Those often add a few minutes to Asr, which `adjust` can match
- A toast when each prayer begins (turn it off in `/config`). `/prayers` lists today's times
- A toast when a prayer's time is nearly over: `⏳ Dhuhr ends in 15 min (16:32)`. It comes once per prayer, also if you start a session in those last minutes. Set how many minutes before in `/config` (15 by default, 0 turns it off). For Asr it warns before the makruh minutes start: `⏳ Asr: makruh in 15 min (18:23), sunset 18:38`

### 🎬 replay-theater

Steps through the edits Claude Code made in the last turn, one diff at a time.

![replay-theater: one diff from the last Claude Code turn in a pane](../images/replay-theater.png)

- Run `/replay` after a turn that edited files
- The first turn with edits shows a toast. After that, the status line shows the last turn's count instead (`▶ /replay: 3 edits`)
- `n` and `p` step, `q` closes

### 📝 md-preview

Renders the Markdown files Claude Code edits, like GitHub does.

![md-preview: a Markdown diff on the left, the GitHub-style rendered page on the right](../images/md-preview.png)

- When Claude edits a `.md`, `.mdx` or `.markdown` file, a toast says so (once per file per turn). Files written by shell commands count too. If Claude runs a shell command, md-preview compares the repo's Markdown files before the first command and at the end of the turn
- `/md` opens a pane on the latest one, `/md <path>` on any file
- `/md compare <a> <b>` shows two files side by side under their names, for picking between option A and option B
- `/md open` (or `o` in the pane) opens the rendered page full size in your browser, from a temp file with working links
- Keys: `n`/`p` next and previous file, `b` before and after side by side (stacked when the pane is narrow), `o` browser, `r` render again, `t` page or text view, `q` close. The arrow keys scroll
- It draws again when the file you're looking at changes
- It renders the files Claude edits ahead, in the background when the turn ends, so `/md` opens fast. Pages it already drew are kept, so `n`/`p` back to a file is instant
- A green bar marks the blocks the last edit changed
- **Renderer, best first:**
  1. GitHub's own renderer through `gh api /markdown`, when the file is in a repo with a GitHub remote, git does not ignore it, and `gh` is signed in
  2. A small built-in renderer, when `gh` is missing, signed out or offline
  3. A text view, without Chrome or a terminal that shows images
- Set `githubRenderer` to off to never send anything to GitHub: every page then uses the built-in renderer. Change it in `/config`, or in `settings.json` under `pluginConfigs["md-preview"].options`
- `/mdview` does the same, in case a built-in ever takes `/md`
- **[pane-grid](https://github.com/hwanyong/pane-grid):** with it installed, md-preview shows up in empty grid cells. `/grid place md-preview` draws it in a cell and closes its own pane; `/grid place -` brings the pane back. In a cell its keys work only while the cell is active, `b` and `o` are left to pane-grid's toolbar, and there is no `q`. Without pane-grid nothing changes
- The rendered view needs Google Chrome or Chromium and a terminal that shows images (Ghostty, kitty, iTerm2, WezTerm). It does not work through tmux. Built and tested on macOS. Headless Chrome draws the page in a throwaway profile
- Pages, pictures and that profile go to a temp folder made with `mktemp` for each session (`$TMPDIR/md-preview.XXXXXXXX`), readable only by you, so two sessions or two users never share one
- Scripts in the Markdown never run. The page allows only its own script, and the built-in renderer drops script tags, event handlers and `javascript:` links, also when they are written with HTML entities
- **Privacy:** with the GitHub renderer, the file's text goes to GitHub's API under your own `gh` login. In a GitHub repo, that happens for every Markdown file Claude edits, in the background at the end of the turn, even if you never open `/md`. Files git ignores are never sent: they use the built-in renderer. Nothing else is sent anywhere. Images the file links to on the web load in that Chrome, the same as on GitHub

### 🎵 now-playing

Shows Spotify's current track and lyrics in Claude Code.

![now-playing: the Spotify track, progress, buttons and the lyric line in Claude Code](../images/now-playing.png)

- **Needs** macOS and the Spotify desktop app. It reads Spotify through AppleScript, so there is nothing to log in to
- One line: `🎵 Track · Artist  ━━━━━━────── 1:51/3:14 · ♪ the lyric being sung`
- Paused, the line dims to the track and artist. Spotify closed, the line goes away. The mod never opens Spotify
- **Controls:** click ⏮ ⏸ ⏭ at the end of the line (Claude Code in fullscreen). Or press ctrl+x then Tab to reach the line, then `b` previous, `p` play or pause, `n` next, and Esc to go back. `/music`, `/music next` and `/music prev` work from the prompt anywhere
- The lyric gets its own line under the track, so the buttons never cut it. It shows a moment early and moves 4 times a second, so it keeps up with the singing
- On a narrow window the time is cut first, then the progress bar. The buttons stay
- Terminals can't draw right-to-left scripts (Urdu, Arabic, Persian, Hebrew) properly, so for those songs it looks for romanized lyrics instead. If there are none, the lyric line stays hidden
- **Without the keys**: `/music` plays or pauses, `/music next` and `/music prev` skip
- The first time, macOS asks once to let your terminal control Spotify (Automation). Allow it, or the line stays empty. To change it later: System Settings, Privacy & Security, Automation
- On Linux and Windows it does nothing: no line, no command, nothing runs
- It checks Spotify every 3 s while playing and every 5 s otherwise. The bar moves each second in between. When Spotify is closed it only runs a quick `pgrep`
- **Privacy:** for lyrics it sends the track, artist and album names to [LRCLIB](https://lrclib.net), once per track. Turn lyrics off in `/config` (now-playing) and nothing is sent. Songs without synced lyrics show no lyric

### 📱🐍 reels and snake

YouTube Shorts or a game of Snake in a Claude Code pane while it works.

![snake: a game of Snake in a Claude Code pane, score 13](../images/snake.png)

- Installing them changes nothing until you type `/reels` or `/snake`
- `/reels stop` turns reels off again. For snake, `/snake off` or typing `/snake` again does it
- Reels needs Playwright once, and `/reels` prints the install command
- `/reels login` opens a YouTube window to accept cookies or sign in. Close it, then run `/reels`
- In the reels pane, `j` is next, `k` previous, `m` mute and `x` stop

### 🦇 gotham-night

A Gotham theme for the Claude Code Desktop app that shows whether Claude is working or waiting on you.

![gotham-night: a rainy night city behind the Claude Code chat, the signal lit on the clouds and bats flying out of it](../images/gotham-night.png)

- **Needs** the Desktop app, with Claude Code 2.1.324 or newer in its Code tab. The terminal draws no theme, so there it does nothing
- **Nothing to run.** Start a local session in the Code tab and send a message: the city comes up behind the chat
- **While Claude works:** two searchlights sweep a rainy city of gothic towers under a full moon, with flickering windows, a blinking beacon and fog. Forked lightning strikes behind the skyline, an elevated train crosses the rooftops and an airship drifts under the clouds
- **When Claude needs you:** its turn ended, it asks you a question, or a permission prompt is still unanswered after 1.5 s. Lightning hits the tower and every window in the city goes dark. Then the signal ignites on the clouds, a red flare rises, the windows flicker back on and a burst of bats scatters. The 1.5 s wait keeps Auto mode quiet, since it settles most asks on its own
- **Every burst is new:** it comes from the signal, the rooftops, either side or the sky, with its own paths, sizes and timing
- **Colors:** night-black with a signal-yellow accent, dark mode only
- Your system's reduced-motion setting stills the scene and hides the bats
- **To take it off:** turn the mod off, start a new session, then open Settings, search for `code appearance` and choose Remove colors
- **Known gap:** there is no event for the moment you approve a permission prompt, so after you approve one the signal stays lit until that tool finishes. Background subagents and other plugins' tool calls never change the signal

### 🟩 matrix-mode

A Matrix theme for the Claude Code Desktop app that shows whether Claude is working or waiting on you.

![matrix-mode: green code rain slowed to a crawl, parting in the upper right for a prompt that reads your move with a block cursor](../images/matrix-mode.png)

- **Needs** the Desktop app, with Claude Code 2.1.324 or newer in its Code tab. The terminal draws no theme, so there it does nothing
- **Nothing to run.** Start a local session in the Code tab and send a message: the rain starts behind the chat
- **While Claude works:** columns of green glyphs fall in three depths: small, dim and slow far away, large and bright up close, each with a white-hot head and a fading tail. The rain is thick at the edges and thin behind the chat, so the words stay easy to read
- **When Claude needs you:** its turn ended, it asks you a question, or a permission prompt is still unanswered after 1.5 s. The rain slows to a crawl and dims, a few columns stop where they are, and in the upper right a prompt types out `> your move`. Its block cursor blinks for as long as it waits
- **Every time is new:** each wait picks its own columns to stop
- **Colors:** green-black with a phosphor-green accent, dark mode only
- Your system's reduced-motion setting stops the rain and shows the prompt already typed
- **To take it off:** turn the mod off, start a new session, then open Settings, search for `code appearance` and choose Remove colors
- **Known gap:** there is no event for the moment you approve a permission prompt, so after you approve one the needs-you scene stays until that tool finishes. Background subagents and other plugins' tool calls never change it

### 💠 stark-lab

A JARVIS theme for the Claude Code Desktop app that shows whether Claude is working or waiting on you.

![stark-lab: a dark holographic workshop, the arc reactor at the right locked and glowing gold inside targeting brackets, ping rings spreading from it](../images/stark-lab.png)

- **Needs** the Desktop app, with Claude Code 2.1.324 or newer in its Code tab. The terminal draws no theme, so there it does nothing
- **Nothing to run.** Start a local session in the Code tab and send a message: the lab comes up behind the chat
- **While Claude works:** a dark workshop with a floor grid running to the horizon. At the right a holographic arc reactor turns, its four rings counter-rotating at different speeds and its core breathing. A scan line sweeps the floor, motes rise, a robot arm idles at the bench, and a waveform, a dial and level bars hang in a projector's light
- **When Claude needs you:** its turn ended, it asks you a question, or a permission prompt is still unanswered after 1.5 s. The rings spin down and lock with their notches lined up, the core flares gold-white and pulses, sparks pop, targeting brackets close in around the reactor and slow rings spread from it like a ping. The panels at the left dim and freeze
- **Every time is new:** each lock starts from its own ring angles and throws its own sparks
- **Colors:** blue-black with a cyan hologram accent and one warm gold, dark mode only
- Your system's reduced-motion setting stills the lab and hides the sparks, pings and motes
- **To take it off:** turn the mod off, start a new session, then open Settings, search for `code appearance` and choose Remove colors
- **Known gap:** there is no event for the moment you approve a permission prompt, so after you approve one the needs-you scene stays until that tool finishes. Background subagents and other plugins' tool calls never change it

### 🪐 interstellar

An Interstellar theme for the Claude Code Desktop app that shows whether Claude is working or waiting on you.

![interstellar: deep space, a black hole with a glowing disc at the upper right, a small ring ship below it sending signal rings, an ice planet in the lower left](../images/interstellar.png)

- **Needs** the Desktop app, with Claude Code 2.1.324 or newer in its Code tab. The terminal draws no theme, so there it does nothing
- **Nothing to run.** Start a local session in the Code tab and send a message: deep space opens behind the chat
- **While Claude works:** a black hole sits in the upper right: a pitch-black shadow, a thin photon ring, lensed light bending over the top, and a bright disc crossing in front with knots of light running along it. Stars twinkle and drift, an ice planet's limb fills the lower left corner, and a tiny ring ship crosses the sky on a long arc toward the hole
- **When Claude needs you:** its turn ended, it asks you a question, or a permission prompt is still unanswered after 1.5 s. The ship holds station below the black hole and blinks its beacon, sending amber rings out from itself. The photon ring burns hotter and pulses, and a handful of shooting stars streak past
- **Every time is new:** each wait throws its own shooting stars
- **Colors:** deep-space black with an amber accent, dark mode only
- Your system's reduced-motion setting stills the sky and hides the shooting stars
- **To take it off:** turn the mod off, start a new session, then open Settings, search for `code appearance` and choose Remove colors
- **Known gap:** there is no event for the moment you approve a permission prompt, so after you approve one the needs-you scene stays until that tool finishes. Background subagents and other plugins' tool calls never change it

### 🍥 akatsuki-night

An Akatsuki theme for the Claude Code Desktop app, for Naruto fans, with one night scene that does not change with Claude's state.

![akatsuki-night: a blood-red moon with three comma marks in its eye over a shrine gate, red clouds with pale outlines and crows resting on the gate](../images/akatsuki-night.png)

- **Needs** the Desktop app, with Claude Code 2.1.324 or newer in its Code tab. The terminal draws no theme, so there it does nothing
- **Nothing to run.** Start a local session in the Code tab and send a message: the night comes up behind the chat
- **The scene:** a blood-red moon hangs low at the right behind a shrine gate, and an eye in it turns its three comma marks a step at a time. Red clouds with pale outlines drift in three layers, crows sit still on the gate, a bare tree and a temple roof, and embers rise
- **One scene:** it looks the same while Claude works, when its turn ends and when it asks you something.
- **Colors:** red-black with a crimson accent, dark mode only
- Your system's reduced-motion setting stills the night
- **To take it off:** turn the mod off, start a new session, then open Settings, search for `code appearance` and choose Remove colors

## 🛠️ Build your own

Start from [Getting started with Claude Code mods](https://claude.dev/blog/getting-started-with-claude-code-mods/). The validate and test commands and the new-mod checklist are in [CONTRIBUTING.md](../CONTRIBUTING.md).

### 🪤 Gotchas

- JSX compiles to `h(...)`, so a variable named `h` breaks every element after it
- Claude Code refuses a command name it already has, like `/agents` or `/recap`. Catch the error from `$.command.register`, or the rest of `session.start` never runs
- Add `.catch()` to background work you don't await, or the tests fail at teardown
- Check what the shell runs, not quoted text. A heredoc that mentions `git commit --amend` is not an amend
