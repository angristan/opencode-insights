# opencode-insights

Explore model usage, token counts, costs and tool calls in [OpenCode](https://opencode.ai/) v2 for Web and Desktop.

Run `/insights` in a session or choose **Insights** from the panel menu. Compare the last **7**, **30** or **90** calendar days across all projects on the connected server. Choose **This project** to narrow the results to the current project.

## Install

Clone this repository into the plugin directory on the OpenCode server:

```sh
mkdir -p ~/.config/opencode/plugins
git clone https://github.com/angristan/opencode-insights.git ~/.config/opencode/plugins/opencode-insights
```

Enable **Insights** in **Settings → Extensions → Plugins** on each client if prompted. No build or API key is required. The `opencode-insights` package on npm is a different project.

## Explore usage

**Responses**, **Tokens** and **Cost** rank models by the selected measure. The treemap and list show each model’s share of the total attributed to models. Select a tile or row for details. **Other** opens the full list. Hover over a daily bar or tap it to see the date and value.

Each provider and model pair keeps the same theme color across projects, periods and measures. Several models can share a color.

**Tools** ranks tools by call count. Each bar shows the tool’s share of all calls. Expand a row for exact counts of successful, failed and unfinished calls.

- Success and failure rates use finished calls only.
- **Median** uses calls with a recorded duration. A dash means no duration was available.
- OpenCode counts Code Mode as `execute`. Its nested operations aren’t listed separately.

## How the numbers work

- One prompt can lead to several model responses, including responses from subagents.
- Token totals add input, visible output, reasoning, cache reads and cache writes. K, M, B and T mean thousand, million, billion and trillion.
- Totals include compaction. Per-model rows combine variants and exclude compaction.
- OpenCode reports costs in USD. Costs can be estimates, and subscription usage can show $0.

Insights reads [aggregate session statistics](https://opencode.ai/docs/build/api/) from the connected OpenCode server. On a shared server, **All projects** can include other people’s activity. The plugin never requests transcripts or tool inputs and outputs. It has no separate database or background collector.

The panel refreshes once a minute while visible. OpenCode provides daily response counts directly. Selecting **Tokens** or **Cost** requests daily aggregates for both measures. The panel reuses past days until you change projects or refresh manually. It requests tool statistics only while **Tools** is selected.

## Development

Targets OpenCode v2.6.7 and [GUI contract](https://opencode.ai/docs/build/plugins/gui/) 1.22. Run `bun test` for the simulated GUI tests.

## License

[MIT](LICENSE). Provider icons and color logic adapted from OpenCode’s [icons](https://github.com/anomalyco/opencode/tree/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/ui/src/assets/icons/provider), [Sources](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/desktop/plugins/sources/panel.js#L10-L29) and [Context](https://github.com/anomalyco/opencode/blob/e78283a2217c8c7501c5b45a4687ab1781f8e8c2/packages/desktop/plugins/context/palette.js) retain their [MIT notice](LICENSE.icons).
