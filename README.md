# Local usage

A standalone [OpenCode](https://opencode.ai/docs/build/plugins/gui/) panel for Web and Desktop. Run `/local-stats` in a session or choose **Local usage** from the panel menu.

Choose **7d**, **30d** or **90d** for all projects on the connected server. **This project** filters to the current project when one is available. Switch between **Responses**, **Tokens** and **Cost**. Hover over a bar or tap it to see the date and value. Expand a model for token and cost details.

The panel reads [OpenCode session statistics](https://opencode.ai/docs/build/api/) and refreshes once a minute while visible. It requests aggregate data only. It has no provider credentials, background collection or separate database.

- One prompt can lead to several model responses, including responses from subagents.
- Token totals add input, visible output, reasoning, cache reads and cache writes. K, M, B and T mean thousand, million, billion and trillion.
- Totals include compaction. Per-model rows combine variants and exclude compaction.
- Reported costs are in USD and may be estimates. Subscription usage can show $0.

OpenCode provides daily response counts directly. The first time you select Tokens or Cost, the panel requests daily aggregates for both measures. It reuses past days until you change projects or refresh manually.

## Local installation

Link this checkout into `~/.config/opencode/plugins/` on the OpenCode server. Enable **Local usage** in **Settings → Extensions → Plugins** on each client if prompted.

```sh
mkdir -p ~/.config/opencode/plugins
ln -s "$PWD" ~/.config/opencode/plugins/opencode-usage
```

Targets OpenCode v2.6.7 and GUI contract 1.22. Run `bun test` for the simulated GUI tests.
