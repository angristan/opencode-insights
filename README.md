# Local usage

A standalone [OpenCode](https://opencode.ai/docs/build/plugins/gui/) panel for Web and Desktop. Run `/local-stats` in a session or choose **Local usage** from the panel menu.

Choose **7d**, **30d** or **90d** for all projects on the connected server. **This project** filters to the current project when one is available.
Switch between **Responses**, **Tokens** and **Cost** to compare models by the selected measure. The treemap and ranked list show each model’s share of usage attributed to models. Each provider and model pair keeps the same theme color across projects, periods and measures. Several models can share a color. Select a tile or row for details. **Other** groups smaller models and opens the full list. Hover over a daily bar or tap it for the date and value.

Select **Tools** to rank tools by call count. Each bar shows the tool’s share of all calls. Success and failure rates use finished calls only. **Failed** shows the failure rate for each tool. **Median** uses calls with a recorded duration (— means unavailable). Expand a row for exact counts, including unfinished calls. OpenCode counts Code Mode as `execute` and doesn’t list its nested operations separately.

The panel reads [OpenCode session statistics](https://opencode.ai/docs/build/api/) and refreshes once a minute while visible. It requests aggregate data only. It has no provider credentials, background collection or separate database.

- One prompt can lead to several model responses, including responses from subagents.
- Token totals add input, visible output, reasoning, cache reads and cache writes. K, M, B and T mean thousand, million, billion and trillion.
- Totals include compaction. Per-model rows combine variants and exclude compaction.
- Reported costs are in USD and may be estimates. Subscription usage can show $0.

The panel requests tool statistics only while **Tools** is selected. OpenCode provides daily response counts directly. The first time you select Tokens or Cost, the panel requests daily aggregates for both measures. It reuses past days until you change projects or refresh manually.

The color scheme adapts OpenCode’s [Sources](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/desktop/plugins/sources/panel.js#L10-L29) and [Context](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/desktop/plugins/context/palette.js) panels. Provider icons come from [OpenCode](https://github.com/anomalyco/opencode/tree/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/ui/src/assets/icons/provider) under the [MIT license](LICENSE.icons).

## Local installation

Link this checkout into `~/.config/opencode/plugins/` on the OpenCode server. Enable **Local usage** in **Settings → Extensions → Plugins** on each client if prompted.

```sh
mkdir -p ~/.config/opencode/plugins
ln -s "$PWD" ~/.config/opencode/plugins/opencode-usage
```

Targets OpenCode v2.6.7 and GUI contract 1.22. Run `bun test` for the simulated GUI tests.
