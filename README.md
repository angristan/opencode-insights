# opencode-insights

Token usage, costs and tool calls in [OpenCode](https://opencode.ai/) v2 for Web and Desktop.

<p align="center">
  <img src="docs/tokens.png" width="360" alt="Daily token usage and model rankings over 30 days">
  <img src="docs/tools.png" width="360" alt="Tool calls, failure rates and median durations, with shell calls expanded">
  <br>
  <sub>Panel previews with sample data</sub>
</p>

## Install

On the OpenCode server:

```sh
mkdir -p ~/.config/opencode/plugins
git clone https://github.com/angristan/opencode-insights.git ~/.config/opencode/plugins/opencode-insights
```

Enable **Insights** in **Settings → Extensions → Plugins** if prompted. The npm package with the same name is a different project.

Run `/insights` in a session to see the last 7, 30 or 90 days for the current project or all projects. Click a model or tool for details.

## How OpenCode counts usage

- One prompt can produce several responses, including replies from subagents.
- Token totals include reasoning, cache reads and cache writes. The total also includes compaction, which OpenCode leaves out of the model breakdown.
- Costs are in USD and may be estimates. Subscription usage can show $0.
- Code Mode appears as `execute`. OpenCode doesn’t list nested calls separately. Failure rates use finished calls only.

Insights reads aggregate statistics from the connected server. On shared servers, **All projects** can include other people’s activity. The plugin never requests transcripts, tool inputs or tool outputs.

Targets OpenCode v2.6.7 (GUI 1.22). Run `bun test` for the panel tests.

[MIT](LICENSE) · [OpenCode attribution](LICENSE.icons)
