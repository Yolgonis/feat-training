# Feat Training Tracker

Feat Training Tracker is a Foundry VTT module for tracking downtime progress toward earning feats. It is built for the `dnd5e` system and keeps training progress visible on the character sheet.

The module adds a graduation-cap tab to character sheets. A feat is linked to the character, the GM adds the hours trained during downtime, and the character rolls an ability check at each checkpoint until the feat is earned.

![The GM dashboard](docs/screenshots/dashboard.png)

## Features

- Adds a Feat Training tab to character and NPC sheets (NPC sheets: GM only).
- **Progress is tracked in hours**, so sessions of any length (2, 5 or 8 hours) count correctly. Add hours takes the hours trained; Set hours writes the total directly (checkpoints below the new value count as passed, a value exactly on a checkpoint still requires its check).
- Drag a feat onto the tab to start training (the feat is not added to the character). The goal comes from the feat's category: Origin 480, Fighting Style 640, General 960 hours. Epic Boons are not trainable unless allowed in the settings. The GM can set a manual goal or switch back to the automatic one; a manual goal on training in progress is kept when a feat is linked.
- The goal is split into 10 checkpoints; the last one sits at 100%. Checkpoints cannot be skipped: added hours stop at the next checkpoint until its check is passed. Passed checkpoints survive corrections; only Reset clears them.
- Checkpoint checks are real dnd5e ability checks (advantage, exhaustion and bonuses apply) against DC 15. The ability is picked automatically from the character's class (primary ability of the highest-level class, the higher score if there are several; without a class, the highest score).
- **Failure and recovery:** a failed check drops progress to the previous checkpoint, and hours count double until the failed point is reached again. A natural 1 always fails and drops progress two checkpoints back. The tab shows the recovery state to GM and player.
- **Completion:** passing the final check posts a chat message. The GM then grants the linked feat with Grant feat, through dnd5e's advancement flow (for example the feat's ability score increase). The training resets once the feat is on the character.
- The tab stays open after sheet updates and re-renders.

![The training tab at a checkpoint](docs/screenshots/sheet-tab.png)
- Interface in English and Turkish.

## Feat picker

A character with no feat in training shows a **Choose a feat** button on the training tab. It opens a window listing the feats in every Item compendium the user can see, with a name search and category and source (compendium) filters; clicking a name opens the feat's sheet. Non-repeatable feats the character already has are disabled as "Already known". Epic Boons are listed only while *Allow Epic Boon training* is on.

- A **player** clicks **Request**: the request is stored on the character (`flags.feat-training.request`), the active GM is notified and the tab shows a "Feat requested" banner. The player can take it back with **Cancel request**.
- The **GM** sees the request on the character's dashboard row: **Approve** starts the training (with the automatic goal for the feat's category), **Decline** removes the request. On a row without a request, **Choose feat** opens the same window and links the chosen feat directly. Drag and drop works as well.
- While the tab is hidden from players (*Show training tab to players* off), players cannot open the picker.
- **Sources:** the gear button in the picker lets the GM choose which compendiums are listed (world setting `pickerPacks`; empty means all, and it applies to players too). Use it to leave out the feat copies shipped by automation modules. Compendiums that share a name are shown with the name of the book they belong to.

![The feat picker](docs/screenshots/feat-picker.png)

## GM dashboard

All GM management lives on one screen. Open it from the graduation-cap button under Token controls, from the **Open dashboard** button in the module settings, or from a macro (see API). On the character sheet the GM only has an **Open dashboard** button.

**Trainings** tab:

- Every player character is a row, including those without a training. A row shows the feat, a progress bar with checkpoint markers, the hours and the status (Training, Checkpoint, Recovery, Complete, Feat granted, No feat). **Characters** chooses which characters are listed.
- **Add hours** adds the hours trained, **Set hours** writes the total directly, **Goal** changes the target, **Reset** sets the hours back to 0, and a completed training shows a highlighted **Grant feat**.
- **Add hours to group** (top right) adds the same hours to several characters at once, for downtime the party spends together. Every training in progress is ticked by default; a character waiting on a checkpoint check cannot be picked. Each character still follows their own checkpoints and recovery.
- **History** (clock icon) lists the last 30 progress changes of a training: hours added or set, checkpoint checks passed or failed, resets, with who made them and when. **Undo last change** puts the hours, passed checkpoints and recovery back to how they were before the newest change; repeat it to step further back. The history ends with the training (Remove, a new feat, or the feat being granted).
- To fix a mistake: **Remove** deletes the training completely (hours, goal and feat link; a feat already granted stays on the character). After a feat is granted the row shows **Undo grant**, which deletes the granted feat from the character through dnd5e's own delete dialog. The button stays for as long as the feat is on the character.
- If the saved progress is inconsistent (passed checkpoints ahead of the hours), the row shows a "checkpoints ahead of hours" warning; a checkbox in **Set hours** recalculates the passed checkpoints from the hours.
- Drop a feat on a row to start that character's training.
- A summary line counts the characters in training, at a checkpoint, ready to be granted, without a feat, and with a request. Rows waiting on a checkpoint or a grant are highlighted.
- **Grant feat:** the feat's advancement choices (for example +1 to an ability score) go to the character's connected player first; the window opens on the player's screen, and once they confirm, the feat is added and the training resets. If no owner is connected the GM makes the choices. **Shift-click** to make them yourself while the player is connected.
- Click a character's name to open the sheet. The dashboard is live and refreshes when progress changes.

![Add hours to group](docs/screenshots/group-hours.png)

![A training's history](docs/screenshots/history.png)

## Settings

Every rule is on the dashboard's **Settings** tab; the Foundry module settings window only has the button that opens the dashboard. Changes are saved as you make them and open character sheets refresh. **Reset to defaults** restores every rule. All of them are world settings and only the GM can change them.

- **Language:** language of the interface, notifications and chat messages: *Automatic* (each user's Foundry language), *English* or *Türkçe*.
- **Visibility:** *Show training tab to players* (on by default). While off, players do not see the tab; when their character reaches a checkpoint a minimal tab with only the Roll button appears and goes away after the roll.
- **Checkpoints:** DC (15) and number of checkpoints (10). **DC 0** means no roll: checkpoints are passed automatically. **0 checkpoints** means there are none. In both cases a training that reaches its goal completes without a roll and **Grant feat** becomes available.
- **Failure and recovery:** faster progress after a failed checkpoint on or off, the recovery multiplier (2), and how many checkpoints a natural 1 drops (2).
- **Goals (hours):** Origin 480, Fighting Style 640, General 960; *Allow Epic Boon training* (off; when on, Epic Boons use the General goal).

![The Settings tab](docs/screenshots/settings.png)

## API

For macros and other modules, under `game.modules.get("feat-training").api`. These names are stable. A character can be passed as an Actor, an actor id or a UUID. The functions that change progress follow the same rules as the dashboard (checkpoints, recovery, history) and need permission to update the actor.

| Function | What it does |
|---|---|
| `openDashboard()` | Opens the GM dashboard. |
| `openFeatPicker(actor)` | Opens the feat picker for a character. |
| `getTraining(actor)` | Returns a snapshot: `feat` (`uuid`, `name`, `category`, or `null` without a training), `hours`, `goal`, `percent`, `checkpoints`, `passedCheckpoint`, `checkpointDue`, `recoveryUntil`, `complete`, `granted`, `request`, `history`. |
| `startTraining(actor, feat)` | Links a feat (Item or UUID) and starts its training. Resolves to `true` when it started. |
| `addHours(actor, hours)` | Adds trained hours; resolves to the new snapshot. Hours stop at a checkpoint that still needs its check. |
| `setHours(actor, hours, { recalculate })` | Writes the total hours; `recalculate: true` recalculates the passed checkpoints from them. Resolves to the new snapshot. |
| `undoLastChange(actor)` | Undoes the newest history entry. Resolves to `false` when there is none. |
| `removeTraining(actor)` | Removes the training without asking. A feat already granted stays. |
| `grantFeat(actor, { here, force })` | Grants the feat of a completed training, like **Grant feat**. `here: true` opens the choices on this client; `force: true` grants before the training is complete. |

Hooks, called on the client that made the change:

- `featTraining.progress` `(actor, entry)`: progress changed. `entry` is the history record: `type` (`add`, `set`, `pass`, `fail`, `nat1`, `reset`), `before` and `after` (`hours`, `cleared`, `recovery`), `user`, `time`, and `amount` for `add`.
- `featTraining.completed` `(actor)`: the final checkpoint was passed, or the goal was reached in a game without checkpoint rolls.

```js
const api = game.modules.get("feat-training").api;
for (const token of canvas.tokens.controlled) {
  if (api.getTraining(token.actor).feat) await api.addHours(token.actor, 8);
}
```

## Installation

In Foundry, open **Add-on Modules → Install Module** and paste this into **Manifest URL**:

```
https://github.com/Yolgonis/feat-training/releases/latest/download/module.json
```

Then enable Feat Training Tracker in the world's Manage Modules screen.

## Compatibility

- Foundry VTT 13 and 14 (verified on 14)
- dnd5e 5.3 or later (verified on 6.1)

## Translating

Translations live in `scripts/lang-<code>.js`. The English text in the code is the key; a text missing from a dictionary stays in English. To add a language, copy `scripts/lang-tr.js`, list the new file in `module.json` under `scripts` before the main script, and add its name to `LANGUAGE_NAMES` in the main script. `node --test "tests/*.test.cjs"` reports missing and leftover translations.

## Disclaimer

Feat Training Tracker is an independent module by Yolgonis. It is not affiliated with, endorsed by, sponsored by, or approved by Foundry Gaming LLC, Wizards of the Coast LLC, Hasbro, or Dungeons & Dragons.

Foundry Virtual Tabletop and Foundry VTT are trademarks of Foundry Gaming LLC. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC. All trademarks are the property of their respective owners.

## License

MIT. See `LICENSE`. Issues and pull requests are welcome.
