// Checkpoint, recovery and completion rules, run against the real module script inside a
// stubbed Foundry environment.   node --test "tests/*.test.cjs"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const MODULE_ID = "feat-training";
const EXPORTS = [
  "getCheckpointSessions", "getProgressGain", "isNaturalOne", "getTargetSessions", "isTrainingComplete",
  "isAtCheckpoint", "getStoredCleared", "addHours", "setSessions", "rollCheckpointAbilityCheck", "resetTraining", "addHoursToGroup", "getHistory", "undoLastChange", "historyLine", "API"
];
const file = path.join(__dirname, "..", "scripts", "feat-training-tracker.js");
const source = fs.readFileSync(file, "utf8");
const end = source.lastIndexOf("})();");
assert.ok(end > 0, "the script is expected to end with its closing })();");
// The script is one closure; hand its functions out right before it closes.
const instrumented = `${source.slice(0, end)}globalThis.__ft = { ${EXPORTS.join(", ")} };\n${source.slice(end)}`;

const DEFAULTS = {
  language: "en", recoveryEnabled: true, recoveryMultiplier: 2, naturalOneSteps: 2,
  checkpointDC: 15, defaultCheckpointCount: 10,
  goalOriginHours: 480, goalFightingStyleHours: 640, goalGeneralHours: 960
};

function load(settings = {}) {
  const values = { ...DEFAULTS, ...settings };
  const messages = { info: [], warn: [], chat: [], hooks: [] };
  const sandbox = {
    console,
    Hooks: { once() {}, on() {}, callAll: (name, ...args) => messages.hooks.push([name, ...args]) },
    Actor: FakeActor,
    fromUuidSync: () => null,
    game: { settings: { get: (id, key) => values[key] }, i18n: { lang: "en" }, user: { id: "gm", isGM: true } },
    foundry: { applications: { api: { ApplicationV2: class {}, DialogV2: class { static prompt = async options => sandbox.promptAnswer?.(options) ?? null; } } } },
    ui: { notifications: { info: m => messages.info.push(m), warn: m => messages.warn.push(m) } },
    ChatMessage: { create: async data => messages.chat.push(data.content), getSpeaker: () => ({}) },
    CONFIG: { DND5E: { abilities: { str: { label: "Strength" } } } }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(instrumented, sandbox, { filename: file });
  return { ft: sandbox.__ft, messages, values, sandbox };
}

class FakeActor {}
let actorCount = 0;
function makeActor(flags = {}) {
  const data = { ...flags };
  return Object.assign(new FakeActor(), {
    name: "Tester",
    id: `actor${++actorCount}`,
    type: "character",
    img: "",
    items: { get: () => undefined, some: () => false, find: () => undefined, filter: () => [] },
    flags: data,
    getFlag: (id, key) => data[key],
    async update(changes) {
      for (const [key, value] of Object.entries(changes)) {
        const name = key.replace(`flags.${MODULE_ID}.`, "");
        if (name.startsWith("-=")) delete data[name.slice(2)];
        else data[name] = value;
      }
    },
    // The next checkpoint roll: { total, die } or { success, die }.
    nextRoll: { success: true, die: 10 },
    async rollAbilityCheck() {
      const { success, die } = this.nextRoll;
      return [{ isSuccess: success, d20: { results: [{ result: die, active: true }] } }];
    }
  });
}

// An Origin feat: 480 hours, checkpoints every 48.
const origin = (flags = {}) => makeActor({ featCategory: "origin", sessions: 0, ...flags });
const roll = (ft, actor, nextRoll) => {
  actor.nextRoll = nextRoll;
  return ft.rollCheckpointAbilityCheck(actor, "str", ft.getTargetSessions(actor), 10);
};

test("checkpoints split the goal evenly and end on the goal", () => {
  const { ft } = load();
  assert.deepEqual([...ft.getCheckpointSessions(480, 10)], [48, 96, 144, 192, 240, 288, 336, 384, 432, 480]);
  assert.deepEqual([...ft.getCheckpointSessions(960, 4)], [240, 480, 720, 960]);
  assert.deepEqual([...ft.getCheckpointSessions(480, 0)], []);
  // More checkpoints than hours: duplicates and zero are dropped.
  assert.deepEqual([...ft.getCheckpointSessions(5, 10)], [1, 2, 3, 4, 5]);
  assert.equal(ft.getCheckpointSessions(100, 3).at(-1), 100);
});

test("the goal is the manual value, then the feat category, then the default", () => {
  const { ft } = load();
  assert.equal(ft.getTargetSessions(makeActor({ featCategory: "origin" })), 480);
  assert.equal(ft.getTargetSessions(makeActor({ featCategory: "fightingStyle" })), 640);
  assert.equal(ft.getTargetSessions(makeActor({ featCategory: "general" })), 960);
  assert.equal(ft.getTargetSessions(makeActor({ featCategory: "epicBoon" })), 960);
  assert.equal(ft.getTargetSessions(makeActor({ featCategory: "origin", targetSessions: 100 })), 100);
  assert.equal(ft.getTargetSessions(makeActor({})), 640);
  assert.equal(load({ goalOriginHours: 200 }).ft.getTargetSessions(makeActor({ featCategory: "origin" })), 200);
});

test("recovery doubles hours up to the failed point and not beyond", () => {
  const { ft } = load();
  assert.equal(ft.getProgressGain(0, 10, null), 10);
  assert.equal(ft.getProgressGain(48, 10, 96), 20);
  assert.equal(ft.getProgressGain(48, 24, 96), 48);
  assert.equal(ft.getProgressGain(48, 30, 96), 54, "24 h fill the zone, the other 6 count once");
  assert.equal(ft.getProgressGain(95, 1, 96), 1, "never past the failed point at double speed");
  assert.equal(ft.getProgressGain(96, 10, 96), 10);
  assert.equal(load({ recoveryMultiplier: 3 }).ft.getProgressGain(0, 10, 90), 30);
});

test("a natural 1 is read from the kept die", () => {
  const { ft } = load();
  const d20 = results => ({ d20: { results } });
  assert.equal(ft.isNaturalOne(d20([{ result: 1, active: true }])), true);
  assert.equal(ft.isNaturalOne(d20([{ result: 2, active: true }])), false);
  assert.equal(ft.isNaturalOne(d20([{ result: 1, active: false, discarded: true }, { result: 14, active: true }])), false);
  assert.equal(ft.isNaturalOne(d20([{ result: 17, active: false, discarded: true }, { result: 1, active: true }])), true);
  assert.equal(ft.isNaturalOne({ dice: [{ faces: 20, results: [{ result: 1, active: true }] }] }), true);
  assert.equal(ft.isNaturalOne({}), false);
});

test("added hours stop at the next checkpoint and wait for its check", async () => {
  const { ft, messages } = load();
  const actor = origin();
  await ft.addHours(actor, 40);
  assert.equal(actor.flags.sessions, 40);
  await ft.addHours(actor, 100);
  assert.equal(actor.flags.sessions, 48, "stopped at the first checkpoint");
  assert.equal(messages.info.length, 1);

  await ft.addHours(actor, 8);
  assert.equal(actor.flags.sessions, 48, "blocked until the check is passed");
  assert.equal(messages.warn.length, 1);

  assert.equal(await roll(ft, actor, { success: true, die: 12 }), true);
  assert.equal(actor.flags.clearedCheckpoint, 48);
  await ft.addHours(actor, 500);
  assert.equal(actor.flags.sessions, 96, "one checkpoint at a time");
});

test("a failed check drops to the previous checkpoint and starts recovery", async () => {
  const { ft, messages } = load();
  const actor = origin({ sessions: 144, clearedCheckpoint: 96 });
  assert.equal(await roll(ft, actor, { success: false, die: 5 }), false);
  const { history, ...progress } = actor.flags;
  assert.deepEqual(progress, { featCategory: "origin", sessions: 96, clearedCheckpoint: 96, recoveryUntil: 144 });
  assert.equal(messages.chat.length, 1);

  await ft.addHours(actor, 10);
  assert.equal(actor.flags.sessions, 116, "10 h count as 20 while recovering");
  await ft.addHours(actor, 20);
  assert.equal(actor.flags.sessions, 144, "14 h reach the failed point, where the check waits again");
  assert.equal(actor.flags.recoveryUntil, undefined, "recovery ends at the failed point");

  await roll(ft, actor, { success: true, die: 15 });
  await ft.addHours(actor, 10);
  assert.equal(actor.flags.sessions, 154, "normal speed afterwards");
});

test("a natural 1 always fails and drops two checkpoints", async () => {
  const { ft } = load();
  const actor = origin({ sessions: 144, clearedCheckpoint: 96 });
  assert.equal(await roll(ft, actor, { success: true, die: 1 }), false, "fails even when the total beats the DC");
  assert.equal(actor.flags.sessions, 48);
  assert.equal(actor.flags.clearedCheckpoint, 48, "the checkpoint above the new position must be rolled again");
  assert.equal(actor.flags.recoveryUntil, 144);

  await ft.addHours(actor, 100);
  assert.equal(actor.flags.sessions, 96, "recovery still stops at the checkpoint in between");
  await roll(ft, actor, { success: true, die: 10 });
  assert.equal(actor.flags.recoveryUntil, 144, "passing the checkpoint in between does not end recovery");

  const first = origin({ sessions: 48 });
  await roll(ft, first, { success: false, die: 1 });
  assert.equal(first.flags.sessions, 0, "cannot drop below zero");

  const three = origin({ sessions: 144, clearedCheckpoint: 96 });
  await roll(load({ naturalOneSteps: 3 }).ft, three, { success: false, die: 1 });
  assert.equal(three.flags.sessions, 0);
});

test("with recovery turned off a failure only drops the progress", async () => {
  const { ft } = load({ recoveryEnabled: false });
  const actor = origin({ sessions: 144, clearedCheckpoint: 96 });
  await roll(ft, actor, { success: false, die: 5 });
  assert.equal(actor.flags.sessions, 96);
  await ft.addHours(actor, 10);
  assert.equal(actor.flags.sessions, 106);
});

test("training completes only when the final check is passed", async () => {
  const { ft, messages } = load();
  const actor = origin({ sessions: 440, clearedCheckpoint: 432 });
  await ft.addHours(actor, 100);
  assert.equal(actor.flags.sessions, 480);
  assert.equal(ft.isTrainingComplete(actor, 480, 480, 10), false);
  assert.equal(messages.chat.length, 0);

  await roll(ft, actor, { success: false, die: 4 });
  assert.equal(actor.flags.sessions, 432);
  assert.equal(ft.isTrainingComplete(actor, 432, 480, 10), false);

  await ft.addHours(actor, 24);
  assert.equal(actor.flags.sessions, 480);
  await roll(ft, actor, { success: true, die: 18 });
  assert.equal(ft.isTrainingComplete(actor, 480, 480, 10), true);
  assert.match(messages.chat.at(-1), /completed training/);
});

test("DC 0 and zero checkpoints complete without a roll", async () => {
  for (const settings of [{ checkpointDC: 0 }, { defaultCheckpointCount: 0 }]) {
    const { ft, messages } = load(settings);
    const actor = origin();
    const count = settings.defaultCheckpointCount ?? 10;
    await ft.addHours(actor, 1000);
    assert.equal(actor.flags.sessions, 480, JSON.stringify(settings));
    assert.equal(ft.isTrainingComplete(actor, 480, 480, count), true);
    assert.equal(messages.chat.length, 1, "completion is announced once");
    assert.equal(messages.warn.length, 0);
  }
});

test("turning the DC back on does not count unrolled checkpoints as passed", async () => {
  const off = load({ checkpointDC: 0 });
  const actor = origin();
  await off.ft.addHours(actor, 100);
  assert.equal(actor.flags.sessions, 100);
  const on = load();
  assert.equal(on.ft.getStoredCleared(actor, 100, 480, 10), 0);
  await on.ft.addHours(actor, 10);
  assert.equal(actor.flags.sessions, 100, "progress past a checkpoint never moves backwards");
});

test("passed checkpoints survive corrections; records without the flag are derived", async () => {
  const { ft } = load();
  const actor = origin({ sessions: 150, clearedCheckpoint: 144 });
  await ft.setSessions(actor, 100, 480, 10);
  assert.equal(actor.flags.clearedCheckpoint, 144);
  await ft.addHours(actor, 200);
  assert.equal(actor.flags.sessions, 192, "already passed checkpoints do not block again");

  assert.equal(ft.getStoredCleared(origin({ sessions: 100 }), 100, 480, 10), 96);
  assert.equal(ft.getStoredCleared(origin({ sessions: 96 }), 96, 480, 10), 48, "standing on a checkpoint is not passing it");
  assert.equal(ft.isAtCheckpoint(96, 480, 10, 48), true);
  assert.equal(ft.isAtCheckpoint(96, 480, 10, 96), false);
});

test("group hours go to the picked characters, each by their own rules", async () => {
  const { ft, sandbox, messages, values } = load();
  const training = origin({ featUuid: "x", sessions: 10 });
  const recovering = origin({ featUuid: "x", sessions: 48, clearedCheckpoint: 48, recoveryUntil: 96 });
  const waiting = origin({ featUuid: "x", sessions: 48, clearedCheckpoint: 0 });
  const skipped = origin({ featUuid: "x", sessions: 20 });
  const noFeat = makeActor({});
  const all = [training, recovering, waiting, skipped, noFeat];
  values.hiddenActors = [];
  sandbox.game.actors = { filter: fn => all.filter(fn), get: id => all.find(a => a.id === id) };

  let offered;
  sandbox.promptAnswer = options => {
    offered = options.content;
    return { amount: 8, ids: [training.id, recovering.id] };
  };
  await ft.addHoursToGroup();
  assert.equal(training.flags.sessions, 18);
  assert.equal(recovering.flags.sessions, 64, "8 h count double while recovering");
  assert.equal(waiting.flags.sessions, 48);
  assert.equal(skipped.flags.sessions, 20);
  assert.ok(offered.includes(`value="${waiting.id}" disabled`), "a character waiting on a check cannot be picked");
  assert.ok(!offered.includes(noFeat.id), "characters without a training are not offered");

  sandbox.promptAnswer = () => null;
  await ft.addHoursToGroup();
  assert.equal(training.flags.sessions, 18, "cancelling adds nothing");

  all.splice(0, all.length, waiting, noFeat);
  await ft.addHoursToGroup();
  assert.equal(messages.warn.length, 1, "nothing to add to");
});

test("every progress change is recorded and the last one can be undone", async () => {
  const { ft } = load();
  const actor = origin();
  const types = () => Array.from(ft.getHistory(actor), entry => entry.type);
  const progress = () => [actor.flags.sessions, actor.flags.clearedCheckpoint ?? null, actor.flags.recoveryUntil ?? null];

  await ft.addHours(actor, 40);
  await ft.addHours(actor, 40);
  assert.deepEqual(types(), ["add", "add"]);
  assert.equal(ft.historyLine(ft.getHistory(actor)[1]), "Added 40 h (40 → 48)");
  assert.equal(ft.getHistory(actor)[1].user, "gm");

  await ft.addHours(actor, 8);
  assert.deepEqual(types(), ["add", "add"], "a blocked add changes nothing and is not recorded");

  await roll(ft, actor, { success: true, die: 12 });
  await ft.addHours(actor, 48);
  await roll(ft, actor, { success: false, die: 3 });
  assert.deepEqual(types(), ["add", "add", "pass", "add", "fail"]);
  assert.deepEqual(progress(), [48, 48, 96]);

  assert.equal(await ft.undoLastChange(actor), true);
  assert.deepEqual(progress(), [96, 48, null], "the failed check is taken back, recovery included");
  assert.deepEqual(types(), ["add", "add", "pass", "add"]);

  await roll(ft, actor, { success: true, die: 1 });
  assert.equal(types().at(-1), "nat1");
  assert.deepEqual(progress(), [0, 0, 96]);
  await ft.undoLastChange(actor);
  assert.deepEqual(progress(), [96, 48, null]);

  await ft.undoLastChange(actor);
  await ft.undoLastChange(actor);
  assert.deepEqual(progress(), [48, 0, null], "undoing the pass makes the check due again");
  await ft.undoLastChange(actor);
  await ft.undoLastChange(actor);
  assert.deepEqual(types(), []);
  assert.equal(actor.flags.sessions, 0);
  assert.equal(await ft.undoLastChange(actor), false, "nothing left to undo");
});

test("history keeps the last 30 changes and ends with the training", async () => {
  const { ft } = load({ checkpointDC: 0 });
  const actor = origin();
  for (let i = 0; i < 35; i++) await ft.addHours(actor, 1);
  assert.equal(ft.getHistory(actor).length, 30);
  assert.equal(ft.getHistory(actor)[0].before.hours, 5);
  await ft.resetTraining(actor);
  assert.deepEqual([...ft.getHistory(actor)], []);
});

test("the public API is the documented one", () => {
  const { ft } = load();
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const section = readme.slice(readme.indexOf("## API"), readme.indexOf("## Installation"));
  const documented = [...section.matchAll(/^\| `(\w+)\(/gm)].map(match => match[1]).sort();
  assert.deepEqual(Object.keys(ft.API).sort(), documented);
  assert.deepEqual(documented, ["addHours", "getTraining", "grantFeat", "openDashboard", "openFeatPicker", "removeTraining",
    "setHours", "startTraining", "undoLastChange"]);
});

test("API: reading, adding, setting and undoing", async () => {
  const { ft, sandbox, messages } = load();
  const actor = origin({ featUuid: "Compendium.x.Item.y", trainingName: "Alert" });
  const plain = makeActor({});
  sandbox.game.actors = { get: id => [actor, plain].find(a => a.id === id) };
  const { API } = ft;
  const view = value => JSON.parse(JSON.stringify(value));

  assert.deepEqual(view(API.getTraining(plain)).feat, null);
  let state = view(API.getTraining(actor.id));
  assert.deepEqual(state.feat, { uuid: "Compendium.x.Item.y", name: "Alert", category: "origin" });
  assert.deepEqual([state.hours, state.goal, state.percent, state.checkpointDue, state.complete], [0, 480, 0, false, false]);
  assert.equal(state.checkpoints.length, 10);

  state = view(await API.addHours(actor, 60));
  assert.deepEqual([state.hours, state.checkpointDue, state.passedCheckpoint], [48, true, 0]);
  assert.equal(state.history.length, 1);
  assert.equal(messages.hooks[0][0], "featTraining.progress");
  assert.equal(messages.hooks[0][1], actor);
  assert.equal(messages.hooks[0][2].type, "add");

  state = view(await API.setHours(actor, 100));
  assert.deepEqual([state.hours, state.passedCheckpoint, state.checkpointDue], [100, 96, false]);
  state = view(await API.setHours(actor, 20, { recalculate: true }));
  assert.deepEqual([state.hours, state.passedCheckpoint], [20, 0]);

  assert.equal(await API.undoLastChange(actor), true);
  assert.equal(API.getTraining(actor).hours, 100);

  await assert.rejects(() => API.addHours(plain, 4), /has no training/);
  await assert.rejects(() => API.addHours(actor, 0), /hours must be/);
  assert.throws(() => API.getTraining("missing"), /actor not found/);
  assert.throws(() => API.grantFeat(actor), /has not completed/);

  await API.setHours(actor, 480);
  await roll(ft, actor, { success: true, die: 15 });
  assert.equal(API.getTraining(actor).complete, true);
  assert.equal(messages.hooks.filter(([name]) => name === "featTraining.completed").length, 1);

  await API.removeTraining(actor);
  assert.equal(API.getTraining(actor).feat, null);
  assert.equal(API.getTraining(actor).hours, 0);
});
