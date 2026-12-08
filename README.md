# dsh-session-tidy

A session-tidy panel for DeepSeek Harness that keeps a long session list workable.

[中文说明](README.zh-CN.md)

## What it does

The plugin gives you one panel, reachable three ways:

- the **Session tidy** button in the conversation header's utility row, which opens the panel **in the right sidebar** — the conversation stays on screen, and the sidebar's own collapse button brings it back;
- the **Session tidy** icon in the left sidebar, which opens the panel as a **full page** for when you want the wide view; that page carries a **Back to the conversation** button;
- the **Session tidy** tab in the right sidebar, for when the sidebar is already open.

The panel sorts every workspace session into four sections and writes the reason on each row:

| Section | What is in it |
|---|---|
| Suggested for archiving | Idle for the whole window with nothing left to do, or explicitly finished. |
| Held back | Idle, but something still needs it. |
| Active | Running, pinned, or active within the idle window. |
| Archived | Already archived; restore from here. |

Each section offers its own batch action: archive, pin, unpin, unarchive. Archiving always asks for confirmation inside the panel; the other batch actions ask once more than five sessions are selected. A **Mark done** button on a row that is past the idle window makes it Suggested without reading its log, unless something is still active for it.

Every row states when the session was last used, in words the way the harness words it — *3 minutes ago*, *2 hours ago*, *5 days ago* — beside the reason it sits in its section. A thin **overview strip** above the sections shows the four sections' share of every session at a glance.

The panel opens on what needs a decision: **Suggested for archiving** and **Held back**. Everything else is one click away behind **Show all**, so the first screen is never a wall of archived rows.

In the left sidebar, the row stays exactly as the harness draws it — its status dot already says what is happening right now, and three attempts at adding a second mark all read worse. The plugin adds only what the host cannot show:

- a line on the row's **hover card** saying what the panel would say about that session, such as *Ready to archive* or *Leave it: something is unfinished*;
- a **Put away** button that appears on the row only for a session the panel would call archivable, so a session that still needs work never offers it;
- **Mark done** in the row's menu.

The hover line and the button come from the same computation the panel shows, so the two never disagree.

Every action is appended to a local log file. The panel shows the latest entries and the file path.

## Rules

- **Never suggested:** a running session, a pinned session, the session you have open, or a session that Harness reports as active (a turn, a background job, a subagent, or a scheduled task).
- **Suggested:** idle for at least `thresholdDays` (7 by default) and the last turn in its log completed normally.
- **Suggested by your mark:** you marked it done. Its log is not read.
- **Suggested with a closed diagnosis:** a diagnosis trace in the session's working directory links to it with a closed `status` and no `feedback.outcome: pending` (see [ascend-sleuth](https://github.com/pillumina/ascend-sleuth) traces). The trace supplies the reason; the session's own log is still checked, so a question asked after the diagnosis closed still holds it back.
- **Held back:** something is still active; the last message is yours and has no reply; the last turn did not complete; the log was not read because this snapshot's budget ran out (refreshing continues where the last snapshot stopped); or Harness supplied no activity time for the session.
- **Held back is not a lock.** **Archive anyway** in that section archives the selected sessions after the same confirmation. Harness still refuses a session that is active, so nothing running is stopped.
- **Archiving never stops work.** Harness refuses to archive an active session and the panel reports the refusal.
- **Pinning and archiving exclude each other.** Harness drops the pin when a session is archived.

"Idle" is the time Harness keeps for the session list: the last message you sent, or the session's creation time when you never sent one. A reply from the agent does not move it.

## Install

Requires DSH `>=0.2.2-rc.5 <0.3.0`. The package is plain JavaScript with no build step and no dependencies.

```sh
# from GitHub
dsh plugin --profile <name> add github:pillumina/dsh-session-tidy

# from a checkout
dsh plugin --profile <name> add /path/to/dsh-session-tidy
```

## Use

1. Click the **Session tidy** button in the header's utility row to open the panel beside the conversation, or the sidebar's panel icon for the full page.
2. Read the sections, tick the rows you want, and use the section's button.
3. Narrow the list with the search box, the **Workspace** filter, and the **Sort** menu.
4. Change **Idle days** to move the window; the panel saves the value.
5. **Action log** shows the latest entries and where the log file lives.

## Data and privacy

The plugin reads local Harness data only:

- session headers, cached titles, and last-prompt times;
- the session log of cold candidates, to find the last turn boundary (cached per log revision);
- up to `maxTraceFiles` YAML files in a session working directory's `traces/` directory, each up to 2 MiB, to read `harness_session`, `status`, and `feedback.outcome`.

Nothing is sent anywhere. The plugin writes Harness's own archive and pin state, plus two files under `$DSH_HOME/plugins/dsh-session-tidy/`:

- `state.json` — the idle window you set in the panel and the done marks;
- `actions.jsonl` — one line per attempted action.

## Configuration

The patch row accepts these fields; set them in your profile's `cordis.patch.yml`.

| Field | Default | Meaning |
|---|---|---|
| `thresholdDays` | `7` | Initial idle window. The value saved from the panel overrides it. |
| `maxDeepChecks` | `120` | How many cold sessions per snapshot may have their log read. The rest are held back as "log not read"; cached reads do not count. |
| `maxTraceFiles` | `2000` | How many trace files are read per working directory. |

## Status

0.2.0 adds the global page, the header button, the activity dots, the workspace filter, and the sort menu over 0.1.0's right-sidebar tab. It was written against DSH 0.2.2-rc.5 and passes `npm run check` and `npm test`. The panel's appearance has not been reviewed in a running Harness, so treat it as early.

## Limitations

- Archived sessions show the title Harness has cached; no extra log read is done for them.
- Sessions are never renamed. Renaming a cold session requires resuming its agent, which this version avoids.
- The done marks and the panel's idle window live in this plugin's state file, not in the Harness profile.
- The activity dot in the left sidebar hides while a row is hovered, because the harness reserves that space for the row's own action buttons.

## Development

```sh
npm run check   # manifest, packaged files, syntax, locale metadata, icon, route agreement, view-rule parity
npm test        # unit tests for the classification rules and the view rules (Node 22+)
```

The browser bundle cannot import its own package (the client module system refuses a row that declares itself), so `client.js` carries its own copy of the pure view rules that `lib/view.js` holds for the Node tests. `npm run check` compares the two copies so they cannot drift apart.

## License

MIT
