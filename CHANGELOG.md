# Changelog

## 1.0.0 (2026-12-16)

First stable release. No functional changes since 0.12.1. From here on the API under `game.modules.get("feat-training").api`, the `featTraining.*` hooks and the data stored on characters stay compatible within 1.x.

## 0.12.1 (2026-12-16)

- Supported versions: Foundry VTT 13.000 to 14.999, dnd5e 5.0.0 to 6.99.99.

## 0.12.0 (2026-12-15)

- Stable API for macros and other modules: `getTraining`, `startTraining`, `addHours`, `setHours`, `undoLastChange`, `removeTraining`, `grantFeat`.
- Hooks `featTraining.progress` and `featTraining.completed`.

## 0.11.0 (2026-12-15)

- Dashboard: **History** lists a training's last 30 progress changes and can undo the newest one.

## 0.10.0 (2026-12-15)

- Dashboard: **Add hours to group** adds the same hours to several characters at once.
- Tests for the checkpoint, recovery and completion rules; they run on every push.

## 0.9.2 (2026-12-15)

- README rewritten in English; this changelog added.
- `module.json` declares the supported dnd5e versions and links the readme and changelog.
- Fixed a light input style that leaked into every Foundry window.

## 0.9.1 (2026-12-01)

- Fixed the blank character sheet after switching from the training tab to another tab.

## 0.9.0 (2026-12-01)

- Dashboard: the **Characters** button chooses which characters are listed.
- Simplified dashboard layout.

## 0.8.4 (2026-11-27)

- Default goals are now Origin 480, Fighting Style 640 and General 960 hours.

## 0.8.3 (2026-11-21)

- First public release (MIT).
- The panel's root CSS class no longer leaks outside the module (it darkened the "ft" labels on chat cards).
- Foundry VTT 14 support.

## Before 0.8

Development builds, numbered 2.x and 3.x at the time and never published:

- Feat picker with search, category and source filters; player requests with GM approval.
- Language setting with a Turkish translation.
- GM dashboard with every control and rule in one place; Remove and Undo grant.
- Grant feat sends the advancement choices to the connected player.
- Progress tracked in hours instead of sessions (old records are converted once, 1 session = 4 hours).
- Configurable rules: DC, checkpoint count, goals, recovery, natural 1, Epic Boons; DC 0 or 0 checkpoints for training without rolls.
- Option to hide the training tab from players.
- Automatic goal from the feat's category, automatic main ability from the class, recovery after a failed checkpoint.
