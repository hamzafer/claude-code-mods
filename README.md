<p align="center"><img src="images/claude-wave.gif" alt="" width="40"></p>

<h1 align="center">Claude Code mods and themes</h1>
<p align="center"><b>Make Claude Code show what it's doing, and look the way you want.</b><br>Plugins for Claude Code, built on function hooks: live lines above the prompt, guards, panes, games and Desktop themes. Install only the ones you want.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/claude-code-mods"><img src="https://img.shields.io/npm/v/claude-code-mods.svg" alt="npm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT"></a>
  <a href="https://github.com/hamzafer/claude-code-mods/actions/workflows/ci.yml"><img src="https://github.com/hamzafer/claude-code-mods/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
</p>
<p align="center"><sub>Our gotham-night and matrix-mode themes were featured in <a href="https://www.youtube.com/watch?v=OMfU5iq8Eik&amp;t=28s">RoboNuggets: Anthropic Just Dropped 7 MASSIVE Claude Features</a> (~1M views)</sub></p>

<a id="mission-control"></a>

![mission-control at 4x: two subagents and a logout feature landing across four files](images/mission-control.gif)

<p align="center"><sub><b>mission-control</b>: every subagent, tool call and file they touch, live. Shown at 4x. <a href="docs/mods.md#%EF%B8%8F-mission-control">Details</a></sub></p>

<a id="-install"></a>
## Install

```sh
npx claude-code-mods@latest
```

Tick the mods you want, press Enter, restart Claude Code. Needs Claude Code 2.1.287+. [Flags and other ways to install](docs/install.md).

<table>
  <tr>
    <td align="center" width="33%"><a href="docs/mods.md#-context-bar"><img src="images/context-bar.png" alt="context-bar: Claude Code context window usage as a stacked bar, a color per category" width="260"></a><br><b>context-bar</b><br>what fills your context</td>
    <td align="center" width="33%"><a href="docs/mods.md#-review-watch"><img src="images/review-watch.png" alt="review-watch: live lines for running Codex and subagent code reviews in Claude Code" width="260"></a><br><b>review-watch</b><br>running code reviews, live</td>
    <td align="center" width="33%"><a href="docs/mods.md#-md-preview"><img src="images/md-preview.png" alt="md-preview: Markdown that Claude Code edits, rendered like GitHub next to the diff" width="260"></a><br><b>md-preview</b><br>Markdown rendered like GitHub</td>
  </tr>
  <tr>
    <td align="center" width="33%"><a href="docs/mods.md#-blast-radius"><img src="images/gallery/blast-radius.png" alt="blast-radius: a Claude Code hook holds rm -rf and lists the files it would delete" width="260"></a><br><b>blast-radius</b><br>see what <code>rm -rf</code> would delete</td>
    <td align="center" width="33%"><a href="docs/mods.md#-switchboard"><img src="images/switchboard.png" alt="switchboard: subagents routed from opus to sonnet and haiku, with confidence and cost" width="260"></a><br><b>switchboard</b><br>cheaper models for subagents</td>
    <td align="center" width="33%"><a href="docs/mods.md#-now-playing"><img src="images/now-playing.png" alt="now-playing: Spotify track, progress bar and synced lyrics inside Claude Code" width="260"></a><br><b>now-playing</b><br>Spotify and its lyrics, live</td>
  </tr>
</table>

<a id="-the-mods"></a>
## The mods

Full descriptions, commands and setup notes are in [docs/mods.md](docs/mods.md). More screenshots are in [docs/demo.md](docs/demo.md).

### See what's happening
- 🛰️ [**mission-control**](docs/mods.md#%EF%B8%8F-mission-control): agents, tool calls and the code they touch
- 📊 [**context-bar**](docs/mods.md#-context-bar): what fills your context window
- 🌦️ [**token-weather**](docs/mods.md#%EF%B8%8F-token-weather): context fill and a prompt-cache countdown
- ⏱️ [**cache-clock**](docs/mods.md#%EF%B8%8F-cache-clock): cache time left, hit rate and misses
- 📍 [**where-am-i**](docs/mods.md#-where-am-i): goal, doing now, waiting on you
- ➡️ [**next-steps**](docs/mods.md#%EF%B8%8F-next-steps): likely next prompts, one key to draft
- 💰 [**usage-meter**](docs/mods.md#-usage-meter): plan usage, resets and session cost
- 🔥 [**heatmap**](docs/mods.md#-heatmap): a GitHub-style grid of your Claude time
- 💳 [**openai-balance**](docs/mods.md#-openai-balance): your OpenAI API credit (needs an Admin key)
- 🪙 [**openrouter-balance**](docs/mods.md#-openrouter-balance): your OpenRouter credit and spend
- 📡 [**agent-radar**](docs/mods.md#-agent-radar): one live line per subagent, shell or agent CLI
- 🔍 [**review-watch**](docs/mods.md#-review-watch): running code reviews, live
- 🌐 [**browser-lanes**](docs/mods.md#-browser-lanes): whether this session has the browser
- 🕌 [**prayer-times**](docs/mods.md#-prayer-times): the current prayer and the next
- 🎬 [**replay-theater**](docs/mods.md#-replay-theater): the last turn's edits, one diff at a time
- 📝 [**md-preview**](docs/mods.md#-md-preview): Markdown edits rendered like GitHub (needs Chrome)

### Guard your repo
- 💥 [**blast-radius**](docs/mods.md#-blast-radius): see what `rm -r` or `Remove-Item -Recurse` would delete before it runs
- 🔑 [**secret-guard**](docs/mods.md#-secret-guard): keeps API keys out of Claude's context and your commits

### Spend less
- 🔀 [**switchboard**](docs/mods.md#-switchboard): cheaper models for subagents, with their costs

### My setup (fork and adapt)
- 👀 [**glance**](docs/mods.md#-glance): meetings, PRs, issues and DMs (needs `gh` and connectors)
- 🚦 [**merge-gate**](docs/mods.md#-merge-gate): holds merges until CI and Codex pass (needs `gh`, Codex)
- 📏 [**rulebook-guard**](docs/mods.md#-rulebook-guard): enforces my writing and git rules
- 💾 [**session-saver**](docs/mods.md#-session-saver): where you left off (needs [unpause](https://github.com/hamzafer/unpause))

### For fun (opt-in)
- 📱 [**reels**](docs/mods.md#-reels-and-snake): Shorts while Claude works
- 🐍 [**snake**](docs/mods.md#-reels-and-snake): Snake while Claude works
- 🎵 [**now-playing**](docs/mods.md#-now-playing): Spotify and its lyrics (needs macOS)

### Themes (Desktop app)
Most themes have two scenes, one while Claude works and one when it needs you; [**akatsuki-night**](docs/mods.md#-akatsuki-night) has one.
<p align="center"><a href="docs/mods.md#-gotham-night"><img src="images/gotham-night.gif" width="560" alt="gotham-night: Why do we fall, Bruce? Searchlights sweep a rainy city, then the signal lights and bats scatter"></a><br><a href="docs/mods.md#-gotham-night"><b>gotham-night</b></a><br>searchlights, then the bat signal</p><!-- [**gotham-night**] -->
<table>
  <tr>
    <td align="center" width="50%"><a href="docs/mods.md#-matrix-mode"><img src="images/matrix-mode.png" alt="matrix-mode: green code rain slowed to a crawl, parting in the upper right for a prompt that reads your move with a block cursor" width="400"></a><br><a href="docs/mods.md#-matrix-mode"><b>matrix-mode</b></a><br>code rain, waiting cursor</td><!-- [**matrix-mode**] -->
    <td align="center" width="50%"><a href="docs/mods.md#-stark-lab"><img src="images/stark-lab.png" alt="stark-lab: a dark holographic workshop, the arc reactor at the right locked and glowing gold inside targeting brackets, ping rings spreading from it" width="400"></a><br><a href="docs/mods.md#-stark-lab"><b>stark-lab</b></a><br>arc reactor, gold flare</td><!-- [**stark-lab**] -->
  </tr>
  <tr>
    <td align="center" width="50%"><a href="docs/mods.md#-interstellar"><img src="images/interstellar.png" alt="interstellar: deep space, a black hole with a glowing disc at the upper right, a small ring ship below it sending signal rings, an ice planet in the lower left" width="400"></a><br><a href="docs/mods.md#-interstellar"><b>interstellar</b></a><br>black hole, ship hailing</td><!-- [**interstellar**] -->
    <td align="center" width="50%"><a href="docs/mods.md#-akatsuki-night"><img src="images/akatsuki-night.png" alt="akatsuki-night: a blood-red moon with three comma marks in its eye over a shrine gate, red clouds with pale outlines and crows resting on the gate" width="400"></a><br><a href="docs/mods.md#-akatsuki-night"><b>akatsuki-night</b></a><br>blood moon, red clouds</td>
  </tr>
</table>

<a id="-community-mods"></a>
## Community mods

Built by other people and maintained in their own repos, so read the code before you install. They show up last in the checklist. [See them all](docs/community.md), or open a PR to add yours.

**Community pick: [image-view](https://github.com/jarrodwatts/claude-image-view)** by [@jarrodwatts](https://github.com/jarrodwatts) shows the images you paste as thumbnails above the prompt.

<p align="center"><img src="images/community/image-view.png" width="600" alt="image-view: a thumbnail of the pasted image, labeled #1, above the prompt that holds [Image #1]"></p>

## More

- [Add your own mod](CONTRIBUTING.md)
- My earlier project: [cursor-commands](https://github.com/hamzafer/cursor-commands), 670+ stars for Cursor slash commands
