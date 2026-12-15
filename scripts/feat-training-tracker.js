(() => {

const MODULE_ID = "feat-training";
const DEFAULT_TARGET_SESSIONS = 640; // saat
const DEFAULT_TRAINING_NAME = "Feat Training Tracker";
const TAB_ID = "feat-training";
const CHECKPOINT_DC = 15;

// İlerleme saat cinsindendir (oturumlar farklı uzunlukta olabilir). Kategoriye göre otomatik hedef.
const FEAT_GOALS_DEFAULT = { origin: 480, fightingStyle: 640, general: 960 };
const LEGACY_HOURS_PER_SESSION = 4;
// Çeviri: koddaki İngilizce metin anahtardır. Sözlükler scripts/lang-<dil>.js dosyalarındadır ve bu
// betikten önce yüklenir; sözlükte olmayan metin İngilizce kalır. Yer tutucular {ad} biçimindedir.
const LANGUAGES = globalThis.FeatTrainingLanguages ?? {};
const LANGUAGE_NAMES = { en: "English", tr: "Türkçe" };
// Çevrilecek metni işaretler (ayar adları gibi sonradan gösterilenler); çeviri gösterilirken t() ile yapılır.
const L = text => text;
function activeLanguage() {
  const choice = game.settings.get(MODULE_ID, "language");
  return choice === "auto" ? game.i18n.lang : choice;
}
function t(text, data) {
  const translated = LANGUAGES[activeLanguage()]?.[text] ?? text;
  return data ? translated.replace(/\{(\w+)\}/g, (match, key) => (key in data ? data[key] : match)) : translated;
}
const FEAT_CATEGORY_LABELS = { origin: L("Origin"), fightingStyle: L("Fighting Style"), general: L("General"), epicBoon: L("Epic Boon") };
function categoryLabel(category) {
  if (FEAT_CATEGORY_LABELS[category]) return t(FEAT_CATEGORY_LABELS[category]);
  // Modülün hedef tanımlamadığı kategoriler (ör. Dark Gift) dnd5e'nin kendi adıyla gösterilir.
  const label = CONFIG.DND5E?.featureTypes?.feat?.subtypes?.[category];
  return typeof label === "string" ? game.i18n.localize(label) : category;
}
// Dil ya da kurallar değişince açık karakter sayfaları yeniden çizilir.
function rerenderActorSheets() {
  for (const app of foundry.applications.instances.values()) {
    if (app.document?.documentName === "Actor") app.render();
  }
}
// Ayarlardan değiştirilebilen kurallar; varsayılanlar Vaelora standartlarıdır.
function cfg(key, fallback) {
  const value = Number(game.settings.get(MODULE_ID, key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
function getFeatGoals() {
  return {
    origin: cfg("goalOriginHours", FEAT_GOALS_DEFAULT.origin),
    fightingStyle: cfg("goalFightingStyleHours", FEAT_GOALS_DEFAULT.fightingStyle),
    general: cfg("goalGeneralHours", FEAT_GOALS_DEFAULT.general),
    epicBoon: cfg("goalGeneralHours", FEAT_GOALS_DEFAULT.general)
  };
}
// 0 geçerli bir değerdir (checkpoint yok / DC 0); yalnızca geçersiz değer varsayılana düşer.
function cfgAllowZero(key, fallback) {
  const value = Number(game.settings.get(MODULE_ID, key));
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}
function getDefaultCheckpointCount() { return Math.round(cfgAllowZero("defaultCheckpointCount", 10)); }
function getRecoveryMultiplier() { return cfg("recoveryMultiplier", 2); }
function getNaturalOneSteps() { return Math.round(cfg("naturalOneSteps", 2)); }
const ACTIVE_TABS = globalThis.FeatTrainingActiveTabs ??= new Map();
const CHECKPOINT_ROLLS = new Set();

const ABILITIES = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma"
};

Hooks.once("init", () => {
  game.settings.registerMenu(MODULE_ID, "dashboard", {
    // Foundry bu alanları ayar penceresi açılırken okur; getter ile o anki dilde gelir.
    get name() { return t("Feat Training Dashboard"); },
    get label() { return t("Open dashboard"); },
    get hint() { return t("Trainings and every rule are managed in the dashboard (also in the Token tools on the scene controls)."); },
    icon: "fas fa-graduation-cap",
    type: FeatTrainingDashboardMenu,
    restricted: true
  });
  game.settings.register(MODULE_ID, "language", { name: L("Language"), hint: L("Language of the training tab, the dashboard and the messages. Automatic follows each user's Foundry language."), scope: "world", config: false, type: String, default: "auto", onChange: () => {
    // Pencere başlığı, sekmeler ve bütün metinler için açık dashboard yeniden açılır.
    rerenderActorSheets();
    if (dashboard?.rendered) reopenDashboard();
  } });
  game.settings.register(MODULE_ID, "checkpointDC", { name: L("Checkpoint DC"), hint: L("Difficulty of the checkpoint ability check. 0 = no roll: checkpoints pass automatically."), scope: "world", config: false, type: Number, default: 15 });
  game.settings.register(MODULE_ID, "goalOriginHours", { name: L("Goal: Origin feats (hours)"), hint: L("Automatic goal for Origin feats."), scope: "world", config: false, type: Number, default: 480 });
  game.settings.register(MODULE_ID, "goalFightingStyleHours", { name: L("Goal: Fighting Style feats (hours)"), hint: L("Automatic goal for Fighting Style feats."), scope: "world", config: false, type: Number, default: 640 });
  game.settings.register(MODULE_ID, "goalGeneralHours", { name: L("Goal: General feats (hours)"), hint: L("Automatic goal for General feats."), scope: "world", config: false, type: Number, default: 960 });
  game.settings.register(MODULE_ID, "defaultCheckpointCount", { name: L("Checkpoints per training"), hint: L("Number of checkpoints per training. 0 = no checkpoints: training completes when the goal is reached."), scope: "world", config: false, type: Number, default: 10 });
  game.settings.register(MODULE_ID, "recoveryEnabled", { name: L("Double progress after a failed checkpoint"), hint: L("When unchecked, a failed checkpoint only sets the training back; there is no faster catch-up."), scope: "world", config: false, type: Boolean, default: true });
  game.settings.register(MODULE_ID, "recoveryMultiplier", { name: L("Recovery speed"), hint: L("Hours count this many times after a failed checkpoint (1 disables the bonus)."), scope: "world", config: false, type: Number, default: 2 });
  game.settings.register(MODULE_ID, "naturalOneSteps", { name: L("Natural 1 setback (checkpoints)"), hint: L("How many checkpoints a natural 1 sets the training back (1 = same as a normal failure)."), scope: "world", config: false, type: Number, default: 2 });
  game.settings.register(MODULE_ID, "hoursMigrated", { scope: "world", config: false, type: Boolean, default: false });
  // Marifet seçicinin listelediği compendium'lar; boş liste = hepsi. Seçicideki dişli düğmesinden yönetilir.
  game.settings.register(MODULE_ID, "pickerPacks", { scope: "world", config: false, type: Array, default: [] });
  // Dashboard tablosunda gizlenen karakterlerin kimlikleri; yeni karakterler varsayılan olarak görünür.
  game.settings.register(MODULE_ID, "hiddenActors", { scope: "world", config: false, type: Array, default: [], onChange: () => { if (dashboard?.rendered) refreshDashboard(); } });
  game.settings.register(MODULE_ID, "allowEpicBoon", { name: L("Allow Epic Boon training"), hint: L("Lets the GM link Epic Boons. They use the General goal."), scope: "world", config: false, type: Boolean, default: false });
  game.settings.register(MODULE_ID, "showToPlayers", {
    name: L("Show training tab to players"),
    hint: L("When unchecked, players don't see the training tab on their character sheets. The GM always sees it."),
    scope: "world",
    config: false,
    type: Boolean,
    default: true,
    onChange: rerenderActorSheets
  });
});

Hooks.once("ready", async () => {
  console.log(`${MODULE_ID} | Ready.`);
  if (game.users.activeGM?.isSelf && !game.settings.get(MODULE_ID, "hoursMigrated")) await migrateToHours();
});

// Eski kayıtlar oturum cinsindendi; bir kerelik saate çevrilir (1 oturum = 4 saat).
async function migrateToHours() {
  const keys = ["sessions", "targetSessions", "clearedCheckpoint", "recoveryUntil"];
  let count = 0;
  for (const actor of game.actors) {
    const update = {};
    for (const key of keys) {
      const stored = actor.getFlag(MODULE_ID, key);
      if (stored === undefined || stored === null) continue;
      const value = Number(stored);
      if (Number.isFinite(value)) update[`flags.${MODULE_ID}.${key}`] = value * LEGACY_HOURS_PER_SESSION;
    }
    if (!Object.keys(update).length) continue;
    await actor.update(update);
    count++;
  }
  await game.settings.set(MODULE_ID, "hoursMigrated", true);
  if (count) ui.notifications.info(t("Feat Training: {count} character(s) converted from sessions to hours.", { count }));
}

// Sekme oyunculardan gizliyken oyuncu yalnızca checkpoint zarı gerektiğinde sekmeyi görür.
function isPlayerViewLimited() {
  return !game.user.isGM && !game.settings.get(MODULE_ID, "showToPlayers");
}

function isCheckpointDue(actor) {
  if (!actor.getFlag(MODULE_ID, "featUuid")) return false;
  const sessions = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const targetSessions = getTargetSessions(actor);
  const checkpointCount = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  if (isTrainingComplete(actor, sessions, targetSessions, checkpointCount)) return false;
  const cleared = getClearedCheckpoint(actor, sessions, targetSessions, checkpointCount);
  return isAtCheckpoint(sessions, targetSessions, checkpointCount, cleared);
}

Hooks.on("renderCharacterActorSheet", async (sheet, html) => {
  if (isPlayerViewLimited() && !isCheckpointDue(sheet.actor)) {
    // Zar sonrası sekme gereksiz kalır: önceki render'dan kalan düğme ve içerik temizlenir,
    // eğitim sekmesi açıksa varsayılan sekmeye dönülür.
    const root = html instanceof HTMLElement ? html : html?.[0] ?? sheet.element;
    const wasActive = root?.querySelector(".feat-training-tab.active, .feat-training-tab-button.active");
    root?.querySelectorAll(".feat-training-tab, .feat-training-tab-button").forEach(el => el.remove());
    rememberTrainingTab(sheet.actor, false);
    if (wasActive || sheet.tabGroups?.primary === TAB_ID) {
      const fallback = ["attributes", "details", "inventory"].find(id => root?.querySelector(`[data-tab="${id}"]`));
      if (fallback) sheet.changeTab(fallback, "primary", { updatePosition: false });
    }
    return;
  }
  await injectTrainingTab(sheet, html);
});

Hooks.on("renderNPCActorSheet", async (sheet, html) => {
  if (!game.user.isGM) return;
  await injectTrainingTab(sheet, html);
});

// Tamamlanan eğitimin feat'i karaktere eklenince (doğrudan ya da advancement penceresi
// bitince) eğitim sıfırlanır; sekme bir sonraki feat'e hazır olur. Ana yetenek ve
// checkpoint sayısı karakter ayarı olarak korunur.
Hooks.on("createItem", async (item, options, userId) => {
  if (userId !== game.user.id || item.type !== "feat") return;
  const actor = item.parent;
  if (!(actor instanceof Actor) || !actor.getFlag(MODULE_ID, "featUuid")) return;

  const sessions = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const targetSessions = getTargetSessions(actor);
  const checkpointCount = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  if (!isTrainingComplete(actor, sessions, targetSessions, checkpointCount)) return;

  const identifier = actor.getFlag(MODULE_ID, "featIdentifier");
  const name = actor.getFlag(MODULE_ID, "trainingName");
  if (!((identifier && item.system?.identifier === identifier) || item.name === name)) return;

  // Yanlış feat verildiyse dashboard'daki "Undo grant" bunu geri alabilsin diye verilen eşya hatırlanır.
  await actor.setFlag(MODULE_ID, "lastGranted", { itemId: item.id, name: item.name });
  await resetTraining(actor);
  ui.notifications.info(t("{actor}'s training was reset. Drop a new feat on the character's row in the dashboard to start again.", { actor: actor.name }));
});

async function resetTraining(actor) {
  const keys = ["sessions", "clearedCheckpoint", "recoveryUntil", "targetSessions", "trainingName",
    "featUuid", "featCategory", "featIdentifier", "featRepeatable", "request", "history"];
  await actor.update(Object.fromEntries(keys.map(key => [`flags.${MODULE_ID}.-=${key}`, null])));
}

function getActorKey(actor) {
  return actor?.uuid ?? actor?.id ?? actor?.name;
}

function rememberTrainingTab(actor, active) {
  const key = getActorKey(actor);
  if (!key) return;
  if (active) ACTIVE_TABS.set(key, true);
  else ACTIVE_TABS.delete(key);
}

function shouldRestoreTrainingTab(actor) {
  const key = getActorKey(actor);
  return key ? ACTIVE_TABS.get(key) === true : false;
}

async function injectTrainingTab(sheet, html) {
  const actor = sheet.actor;
  if (!actor || !["character", "npc"].includes(actor.type)) return;

  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;

  const tabInfo = findSheetTabs(root);
  if (!tabInfo) return;

  const { nav, group, contentParent } = tabInfo;

  let button = nav.querySelector(`[data-tab="${TAB_ID}"]`);

  if (!button) {
    button = document.createElement("a");
    button.classList.add("item", "feat-training-tab-button");
    button.dataset.tab = TAB_ID;
    button.dataset.group = group;
    button.innerHTML = `<i class="fas fa-graduation-cap"></i>`;
    nav.appendChild(button);
  }
  button.title = t("Training");

  let tab = contentParent.querySelector(`.feat-training-tab[data-tab="${TAB_ID}"]`);

  if (!tab) {
    tab = document.createElement("section");
    tab.classList.add("tab", "feat-training-tab");
    tab.dataset.tab = TAB_ID;
    tab.dataset.group = group;
    contentParent.appendChild(tab);
  }

  // Sekme değişimi sayfanın kendi changeTab'ı üzerinden yapılır: sayfa etkin sekmeyi bilmezse
  // (tabGroups eski sekmede kalırsa) o sekmeye geri dönüşte hiçbir şey göstermez, ekran boş kalır.
  const activateTrainingTab = async () => {
    try {
      sheet.changeTab(TAB_ID, group, { updatePosition: false, force: true });
    } catch (error) {
      console.warn(`${MODULE_ID} | changeTab failed, switching manually`, error);
      nav.querySelectorAll(`[data-group="${group}"][data-tab]`).forEach(btn => btn.classList.toggle("active", btn === button));
      contentParent.querySelectorAll(`:scope > .tab[data-group="${group}"]`).forEach(section => section.classList.toggle("active", section === tab));
      if (sheet.tabGroups) sheet.tabGroups[group] = TAB_ID;
    }
    rememberTrainingTab(actor, true);
    await renderFeatTrainingTab(sheet, actor, tab);
  };

  button.onclick = async event => {
    event.preventDefault();
    event.stopPropagation();
    await activateTrainingTab();
  };

  nav.querySelectorAll(`[data-tab]:not([data-tab="${TAB_ID}"])`).forEach(otherButton => {
    if (otherButton.dataset.featTrainingCloseBound === "true") return;
    otherButton.dataset.featTrainingCloseBound = "true";

    // Diğer sekmeye geçişi sayfa kendisi yapar; burada yalnızca eğitim sekmesi unutulur.
    otherButton.addEventListener("click", () => rememberTrainingTab(actor, false));
  });

  await renderFeatTrainingTab(sheet, actor, tab);

  if (shouldRestoreTrainingTab(actor)) {
    setTimeout(() => activateTrainingTab(), 0);
  }
}

function findSheetTabs(root) {
  const knownTabs = [
    "attributes",
    "inventory",
    "features",
    "spells",
    "effects",
    "biography",
    "description",
    "details",
    "stats",
    "activities"
  ];

  const referenceButton = [...root.querySelectorAll("[data-tab]")].find(el =>
    knownTabs.includes(el.dataset.tab) &&
    (el.matches("a, button") || el.closest("nav, .tabs, .sheet-tabs, .tabs-right, .sheet-navigation"))
  );

  if (!referenceButton) return null;

  const nav = referenceButton.closest("nav, .tabs, .sheet-tabs, .tabs-right, .sheet-navigation");
  if (!nav) return null;

  const group = referenceButton.dataset.group || nav.dataset.group || "primary";
  const refTabId = referenceButton.dataset.tab;

  const referenceTab =
    root.querySelector(`.tab[data-tab="${refTabId}"][data-group="${group}"]`) ||
    root.querySelector(`.tab[data-tab="${refTabId}"]`);

  if (!referenceTab?.parentElement) return null;

  const contentParent = referenceTab.parentElement;

  return { nav, group, contentParent };
}

function normalizeCheckpointCount(value) {
  const count = Number(value);
  if (!Number.isFinite(count) || count < 0) return getDefaultCheckpointCount();
  return Math.floor(count);
}

// Hedef eşit parçalara bölünür; her parçanın sonu bir checkpoint'tir. Son checkpoint
// hedefin kendisidir (%100): eğitim ancak onun zarı geçilince tamamlanır.
function getCheckpointSessions(targetSessions, checkpointCount) {
  const count = normalizeCheckpointCount(checkpointCount);

  return Array.from({ length: count }, (_, index) => {
    const checkpointNumber = index + 1;
    return Math.round((targetSessions / count) * checkpointNumber);
  }).filter((value, index, all) => value > 0 && value <= targetSessions && all.indexOf(value) === index);
}

function isTrainingComplete(actor, sessions, targetSessions, checkpointCount) {
  return sessions >= targetSessions
    && getClearedCheckpoint(actor, sessions, targetSessions, checkpointCount) >= targetSessions;
}

// En yüksek geçilmiş checkpoint (oturum sayısı olarak). Flag yoksa (eski
// kayıtlar) mevcut ilerlemenin kesin olarak gerisinde kalan checkpoint'ler
// geçilmiş sayılır; tam üzerinde durulan checkpoint ise henüz geçilmemiştir.
function getClearedCheckpoint(actor, sessions, targetSessions, checkpointCount) {
  // Checkpoint yoksa ya da DC 0 ise zar gerekmez: her şey geçilmiş sayılır. Bu yalnızca okuma içindir;
  // kalıcı yazılan değer için getStoredCleared kullanılır (DC sonradan açılırsa geçmiş bozulmasın).
  if (checkpointCount < 1 || getCheckpointDC() === 0) return targetSessions;
  return getStoredCleared(actor, sessions, targetSessions, checkpointCount);
}

function getStoredCleared(actor, sessions, targetSessions, checkpointCount) {
  const stored = actor.getFlag(MODULE_ID, "clearedCheckpoint");
  // Geçilmiş checkpoint, oturum düzeltmesiyle (ör. çıkarıp geri ekleme) kaybolmaz.
  if (Number.isFinite(stored)) return stored;
  return getCheckpointSessions(targetSessions, checkpointCount).filter(value => value < sessions).pop() ?? 0;
}

function isAtCheckpoint(sessions, targetSessions, checkpointCount, clearedCheckpoint = 0) {
  return sessions > clearedCheckpoint
    && getCheckpointSessions(targetSessions, checkpointCount).includes(sessions);
}

// Eklenen oturumlar geçilmemiş ilk checkpoint'te durur; zar atılmadan atlanamaz.
function getNextBlockingCheckpoint(clearedCheckpoint, targetSessions, checkpointCount) {
  return getCheckpointSessions(targetSessions, checkpointCount).find(value => value > clearedCheckpoint)
    ?? targetSessions;
}

// Başarısız checkpoint sonrası telafi: ilerleme bir önceki checkpoint'e düşer,
// başarısız olunan noktaya kadar eklenen her oturum 2 oturum sayılır.


function getRecoveryUntil(actor, sessions) {
  if (!game.settings.get(MODULE_ID, "recoveryEnabled")) return null;
  const until = Number(actor.getFlag(MODULE_ID, "recoveryUntil"));
  return Number.isFinite(until) && until > sessions ? until : null;
}

// Telafi bölgesinde eklenen oturumlar katlanır; bölge sınırını aşan kısım normal sayılır.
function getProgressGain(current, amount, recoveryUntil) {
  if (!recoveryUntil || current >= recoveryUntil) return amount;
  const zoneSessions = Math.ceil((recoveryUntil - current) / getRecoveryMultiplier());
  if (amount <= zoneSessions) return Math.min(amount * getRecoveryMultiplier(), recoveryUntil - current);
  return (recoveryUntil - current) + (amount - zoneSessions);
}

// Checkpoint'te başarısız olma: bir önceki checkpoint'e dön ve telafi sınırını kaydet.
// steps: kaç checkpoint geriye düşüleceği (doğal 1'de 2). Düşülen noktanın üstündeki
// checkpoint'ler yeniden zar ister.
async function failCheckpoint(actor, current, targetSessions, checkpointCount, { steps = 1 } = {}) {
  const earlier = getCheckpointSessions(targetSessions, checkpointCount).filter(value => value < current);
  const previous = earlier[earlier.length - steps] ?? 0;
  const cleared = getStoredCleared(actor, current, targetSessions, checkpointCount);
  await actor.update({
    [`flags.${MODULE_ID}.sessions`]: previous,
    [`flags.${MODULE_ID}.clearedCheckpoint`]: Math.min(cleared, previous),
    [`flags.${MODULE_ID}.recoveryUntil`]: current
  });
  return previous;
}

// Tutulan d20 doğal 1 mi? (avantaj/dezavantajda tutulan zar)
function isNaturalOne(roll) {
  const d20 = roll?.d20 ?? roll?.dice?.find(die => die.faces === 20);
  if (!d20) return false;
  const kept = d20.results?.filter(result => result.active !== false && !result.discarded) ?? [];
  return kept.length > 0 && kept.every(result => result.result === 1);
}

function getCheckpointDC() {
  return cfgAllowZero("checkpointDC", CHECKPOINT_DC);
}

// Hedef: GM'in elle girdiği değer > bağlı feat'in kategorisi > varsayılan.
function getAutoTarget(actor) {
  return getFeatGoals()[actor.getFlag(MODULE_ID, "featCategory")] ?? null;
}

function getTargetSessions(actor) {
  const manual = Number(actor.getFlag(MODULE_ID, "targetSessions"));
  if (Number.isFinite(manual) && manual > 0) return manual;
  return getAutoTarget(actor) ?? DEFAULT_TARGET_SESSIONS;
}

// Bir feat'i eğitim hedefi olarak bağlar; feat karaktere eklenmez.
async function linkFeat(actor, item) {
  if (item?.type !== "feat" || item.system?.type?.value !== "feat") {
    ui.notifications.warn(t("Only feats can be linked to training."));
    return false;
  }
  const category = item.system.type.subtype || null;
  if (category === "epicBoon" && !game.settings.get(MODULE_ID, "allowEpicBoon")) {
    ui.notifications.warn(t("{feat} is an Epic Boon and cannot be learned through training.", { feat: item.name }));
    return false;
  }
  const current = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  // Süren bir eğitimin elle girilmiş hedefi korunur; otomatiğe geçmek GM'in Set Goal kararıdır.
  const keepManual = current > 0 && Number(actor.getFlag(MODULE_ID, "targetSessions")) > 0;
  const useAuto = Boolean(getFeatGoals()[category]) && !keepManual;
  const target = useAuto ? getFeatGoals()[category] : getTargetSessions(actor);
  await actor.update({
    [`flags.${MODULE_ID}.featUuid`]: item.uuid,
    [`flags.${MODULE_ID}.featCategory`]: category,
    [`flags.${MODULE_ID}.featIdentifier`]: item.system.identifier || null,
    [`flags.${MODULE_ID}.featRepeatable`]: Boolean(item.system.prerequisites?.repeatable),
    [`flags.${MODULE_ID}.trainingName`]: item.name,
    // Bağlanan feat, oyuncunun bekleyen isteğinin yerini alır.
    [`flags.${MODULE_ID}.-=request`]: null,
    // Geçmiş bir eğitime aittir; yeni bağlanan feat temiz başlar.
    [`flags.${MODULE_ID}.-=history`]: null,
    ...(useAuto ? {
      [`flags.${MODULE_ID}.-=targetSessions`]: null,
      [`flags.${MODULE_ID}.sessions`]: Math.min(current, target),
      [`flags.${MODULE_ID}.-=clearedCheckpoint`]: null,
      [`flags.${MODULE_ID}.-=recoveryUntil`]: null
    } : {})
  });
  const names = { actor: actor.name, feat: item.name, category: categoryLabel(category), hours: target };
  if (useAuto) ui.notifications.info(t("{actor} is now training {feat} ({category}, {hours} hours).", names));
  else if (keepManual) ui.notifications.info(t("{actor} is now training {feat}; the manual goal of {hours} hours was kept. Use Goal to switch to automatic.", names));
  else ui.notifications.info(t("{actor} is now training {feat}. This feat has no category; set the goal manually.", names));
  return true;
}

// Karakter bu feat'e zaten sahip mi? Tekrarlanabilir feat'ler (ör. ASI) her zaman verilebilir.
function hasLinkedFeat(actor) {
  const identifier = actor.getFlag(MODULE_ID, "featIdentifier");
  const name = actor.getFlag(MODULE_ID, "trainingName");
  if (actor.getFlag(MODULE_ID, "featRepeatable")) return false;
  return actor.items.some(i => i.type === "feat"
    && ((identifier && i.system?.identifier === identifier) || i.name === name));
}

// Feat verilirken advancement seçimini önce karakterin bağlı oyuncusu yapar (pencere onun ekranında
// açılır); bağlı oyuncu yoksa, ya da GM Shift ile basarsa, seçimi GM yapar.
const SOCKET_NAME = `module.${MODULE_ID}`;

function onlineOwner(actor) {
  return game.users.find(u => !u.isGM && u.active && actor.testUserPermission(u, "OWNER"));
}

async function grantFeat(actor, { here = false } = {}) {
  const owner = here ? null : onlineOwner(actor);
  if (!owner || hasLinkedFeat(actor)) return grantFeatHere(actor);
  game.socket.emit(SOCKET_NAME, { type: "grantFeat", actorUuid: actor.uuid, userId: owner.id });
  ui.notifications.info(t("{player} will choose the feat's options for {actor}. Shift-click Grant feat to choose it yourself.", { player: owner.name, actor: actor.name }));
  return true;
}

// Oyuncu tarafı: GM'in isteği gelince advancement penceresi bu istemcide açılır.
async function onGrantRequest(payload, senderId) {
  if (payload?.type !== "grantFeat" || payload.userId !== game.user.id) return;
  if (!game.users.get(senderId)?.isGM) return;
  const actor = await fromUuid(payload.actorUuid);
  if (!actor?.isOwner) return;
  await grantFeatHere(actor);
}

// Bağlı feat'i karaktere ekler; dnd5e advancement adımları (ör. +1 yetenek) varsa pencereyi açar.
async function grantFeatHere(actor) {
  const feat = await fromUuid(actor.getFlag(MODULE_ID, "featUuid") ?? "");
  if (!feat) {
    ui.notifications.warn(t("The linked feat could not be found."));
    return false;
  }
  if (hasLinkedFeat(actor)) {
    ui.notifications.info(t("{actor} already has {feat}.", { actor: actor.name, feat: feat.name }));
    return false;
  }
  const itemData = feat.pack ? game.items.fromCompendium(feat) : feat.toObject();
  if (!game.settings.get("dnd5e", "disableAdvancements")) {
    const manager = dnd5e.applications.advancement.AdvancementManager.forNewItem(actor, itemData);
    if (manager.steps.length) {
      manager.render(true);
      ui.notifications.info(t("Complete the advancement to grant {feat} to {actor}.", { actor: actor.name, feat: feat.name }));
      return true;
    }
  }
  await actor.createEmbeddedDocuments("Item", [itemData]);
  ui.notifications.info(t("{actor} learned {feat}.", { actor: actor.name, feat: feat.name }));
  return true;
}

async function askGoal(currentGoal, autoGoal) {
  const buttons = [{
    action: "save", icon: "fas fa-check", label: t("Save"), default: true,
    callback: (event, button) => button.form.elements.amount.valueAsNumber
  }];
  if (autoGoal) buttons.push({ action: "auto", icon: "fas fa-wand-magic-sparkles", label: t("Automatic (feat: {hours})", { hours: autoGoal }), callback: () => "auto" });
  const value = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Set Goal") },
    content: `
      <div class="form-group">
        <label>${t("Target Hours")}</label>
        <input type="number" name="amount" value="${currentGoal}" min="1" step="1" autofocus>
      </div>
    `,
    buttons,
    rejectClose: false
  });
  if (value === "auto") return "auto";
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value) || value <= 0) {
    ui.notifications.warn(t("Please enter a valid number."));
    return null;
  }
  return Math.floor(value);
}

// Oturum sayısını yazar. Geçilmiş checkpoint korunur (eski kayıtlarda değişiklikten
// önceki ilerlemeye göre türetilip kalıcı yazılır); yalnızca Reset sıfırlar.
async function setSessions(actor, sessions, targetSessions, checkpointCount, { resetCleared = false } = {}) {
  const previous = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const cleared = resetCleared ? 0 : getStoredCleared(actor, previous, targetSessions, checkpointCount);
  const update = {
    [`flags.${MODULE_ID}.sessions`]: sessions,
    [`flags.${MODULE_ID}.clearedCheckpoint`]: cleared
  };
  if (!getRecoveryUntil(actor, sessions)) update[`flags.${MODULE_ID}.-=recoveryUntil`] = null;
  await actor.update(update);
}

// ---------------- Geçmiş ve geri alma ----------------
// İlerlemeyi değiştiren her işlem (saat ekleme, saat yazma, checkpoint zarı, sıfırlama) karakterde
// flags.feat-training.history listesine yazılır: önceki ve sonraki durumla birlikte. Son kayıt geri alınabilir.
const HISTORY_LIMIT = 30;

function progressSnapshot(actor) {
  const value = key => { const v = actor.getFlag(MODULE_ID, key); return Number.isFinite(v) ? v : null; };
  return { hours: value("sessions") ?? 0, cleared: value("clearedCheckpoint"), recovery: value("recoveryUntil") };
}

function getHistory(actor) {
  const history = actor.getFlag(MODULE_ID, "history");
  return Array.isArray(history) ? history : [];
}

// before: işlemden önce alınmış progressSnapshot. Hiçbir şey değişmediyse kayıt yazılmaz.
async function recordHistory(actor, type, before, extra = {}) {
  const after = progressSnapshot(actor);
  if (before.hours === after.hours && before.cleared === after.cleared && before.recovery === after.recovery) return;
  const entry = { time: Date.now(), user: game.user?.id ?? null, type, before, after, ...extra };
  await actor.update({ [`flags.${MODULE_ID}.history`]: [...getHistory(actor), entry].slice(-HISTORY_LIMIT) });
  Hooks.callAll("featTraining.progress", actor, entry);
}

// Son kaydı geri alır: saat, geçilen checkpoint ve telafi sınırı kayıttan önceki hâline döner.
async function undoLastChange(actor) {
  const history = getHistory(actor);
  const last = history.at(-1);
  if (!last) return false;
  const field = (key, value) => value === null || value === undefined
    ? { [`flags.${MODULE_ID}.-=${key}`]: null }
    : { [`flags.${MODULE_ID}.${key}`]: value };
  await actor.update({
    ...field("sessions", last.before.hours),
    ...field("clearedCheckpoint", last.before.cleared),
    ...field("recoveryUntil", last.before.recovery),
    [`flags.${MODULE_ID}.history`]: history.slice(0, -1)
  });
  return true;
}

function historyLine(entry) {
  const values = { hours: entry.amount, from: entry.before.hours, to: entry.after.hours };
  switch (entry.type) {
    case "add": return t("Added {hours} h ({from} → {to})", values);
    case "set": return t("Hours set ({from} → {to})", values);
    case "pass": return t("Passed the checkpoint at {from} h", values);
    case "fail": return t("Failed the checkpoint ({from} → {to})", values);
    case "nat1": return t("Failed the checkpoint with a natural 1 ({from} → {to})", values);
    case "reset": return t("Progress reset ({from} → {to})", values);
    default: return t("Changed ({from} → {to})", values);
  }
}

async function historyDialog(actor) {
  const history = getHistory(actor);
  const rows = history.toReversed().map((entry, index) => `<li class="${index ? "" : "ftd-history-last"}">
      <span>${historyLine(entry)}</span>
      <small>${escapeHtml(game.users.get(entry.user)?.name ?? "?")} · ${new Date(entry.time).toLocaleString()}</small>
    </li>`).join("");
  const undo = await foundry.applications.api.DialogV2.wait({
    classes: ["ftd-dialog-history"],
    window: { title: t("History — {actor}", { actor: actor.name }) },
    content: history.length
      ? `<ol class="ftd-history">${rows}</ol><p class="hint">${t("The last {count} changes are kept. Undo puts the hours, passed checkpoints and recovery back to how they were before the newest change.", { count: HISTORY_LIMIT })}</p>`
      : `<p>${t("No changes recorded yet.")}</p>`,
    buttons: [
      ...(history.length ? [{ action: "undo", icon: "fas fa-rotate-left", label: t("Undo last change"), callback: () => true }] : []),
      { action: "close", icon: "fas fa-xmark", label: t("Close"), default: true, callback: () => false }
    ],
    rejectClose: false
  });
  if (!undo) return;
  if (await undoLastChange(actor)) ui.notifications.info(t("{actor}'s last change was undone.", { actor: actor.name }));
}

// İşaretler: geçilmiş (altın), zarı bekleyen (vurgulu), ileride (soluk).
function renderCheckpointMarkers(sessions, clearedCheckpoint, targetSessions, checkpointCount) {
  return getCheckpointSessions(targetSessions, checkpointCount).map(checkpointSessions => {
    const percent = (checkpointSessions / targetSessions) * 100;
    const state = checkpointSessions <= clearedCheckpoint ? "passed"
      : checkpointSessions === sessions ? "pending" : "upcoming";
    return `<span class="ft-marker ${state}" style="left: ${percent}%" title="${t("{hours} h", { hours: checkpointSessions })}"></span>`;
  }).join("");
}

async function askSessionAmount(title, defaultValue = 1, { min = 1, label = t("Hours") } = {}) {
  const value = await foundry.applications.api.DialogV2.prompt({
    window: { title },
    content: `
      <div class="form-group">
        <label>${label}</label>
        <input type="number" name="amount" value="${defaultValue}" min="${min}" step="1" autofocus>
      </div>
    `,
    ok: {
      icon: "fas fa-check",
      label: t("Apply"),
      callback: (event, button) => button.form.elements.amount.valueAsNumber
    },
    rejectClose: false
  });
  if (value === null || value === undefined) return null;

  if (!Number.isFinite(value) || value < min) {
    ui.notifications.warn(t("Please enter a valid number."));
    return null;
  }
  return Math.floor(value);
}

// Eğitim tamamlandı: sohbete duyurur. Feat otomatik verilmez; GM sekmedeki
// "Grant Feat" düğmesiyle verir.
async function completeTraining(actor) {
  Hooks.callAll("featTraining.completed", actor);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: t("<b>{actor}</b> completed training: <b>{feat}</b>.", {
      actor: escapeHtml(actor.name),
      feat: escapeHtml(actor.getFlag(MODULE_ID, "trainingName") ?? DEFAULT_TRAINING_NAME)
    })
  });
  ui.notifications.info(actor.getFlag(MODULE_ID, "featUuid")
    ? t("{actor} completed training. The GM can grant the feat from the dashboard.", { actor: actor.name })
    : t("{actor} completed training.", { actor: actor.name }));
}


// Ana yetenek seçilmemişse en yüksek seviyeli sınıfın primary ability'si kullanılır;
// birden fazlaysa (ör. Ranger: DEX/WIS) skoru yüksek olan, sınıf yoksa en yüksek skor.
function getAutoAbility(actor) {
  const scores = actor.system?.abilities ?? {};
  const mainClass = Object.values(actor.classes ?? {})
    .sort((a, b) => (b.system?.levels ?? 0) - (a.system?.levels ?? 0))[0];
  const primary = [...(mainClass?.system?.primaryAbility?.value ?? [])].filter(key => key in ABILITIES);
  const pool = primary.length ? primary : Object.keys(ABILITIES).filter(key => key in scores);
  if (!pool.length) return null;
  return pool.reduce((best, key) => ((scores[key]?.value ?? 0) > (scores[best]?.value ?? 0) ? key : best));
}

function getMainAbility(actor) {
  return actor.getFlag(MODULE_ID, "mainAbility") ?? getAutoAbility(actor);
}

async function rollCheckpointAbilityCheck(actor, ability, targetSessions, checkpointCount) {
  // dnd5e'nin kendi ability check'i: avantaj/dezavantaj, exhaustion, bonuslar
  // ve roll dialog'u sisteme göre işler.
  const rolls = await actor.rollAbilityCheck(
    { ability, target: getCheckpointDC() },
    {},
    { data: { flavor: t("Training Checkpoint — {ability}", { ability: CONFIG.DND5E.abilities[ability]?.label ?? ability }) } }
  );
  const roll = rolls?.[0];
  if (!roll) return null;

  // Doğal 1 toplam ne olursa olsun başarısızdır ve 2 checkpoint geriletir.
  const naturalOne = isNaturalOne(roll);
  const success = roll.isSuccess && !naturalOne;
  const current = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const before = progressSnapshot(actor);

  if (success) {
    // Telafi, başarısız olunan noktaya kadar sürer; aradaki checkpoint'i geçmek onu bitirmez.
    await actor.update({
      [`flags.${MODULE_ID}.clearedCheckpoint`]: current,
      ...(getRecoveryUntil(actor, current) ? {} : { [`flags.${MODULE_ID}.-=recoveryUntil`]: null })
    });
    await recordHistory(actor, "pass", before);
    if (current >= targetSessions) await completeTraining(actor);
    else ui.notifications.info(t("{actor} passed the checkpoint check.", { actor: actor.name }));
  } else {
    const steps = naturalOne ? getNaturalOneSteps() : 1;
    const previousCheckpoint = await failCheckpoint(actor, current, targetSessions, checkpointCount, { steps });
    await recordHistory(actor, naturalOne ? "nat1" : "fail", before);
    const values = { actor: escapeHtml(actor.name), steps, from: current, to: previousCheckpoint, multiplier: getRecoveryMultiplier() };

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: [
        naturalOne
          ? t("<b>{actor}</b> failed the checkpoint check with a natural 1 and fell back {steps} checkpoint(s).", values)
          : t("<b>{actor}</b> failed the checkpoint check.", values),
        t("Progress dropped from <b>{from}</b> hours to <b>{to}</b> hours.", values),
        game.settings.get(MODULE_ID, "recoveryEnabled") ? t("Hours count x{multiplier} until <b>{from}</b>.", values) : ""
      ].filter(Boolean).join("<br>")
    });

    ui.notifications.warn(naturalOne
      ? t("{actor} failed the checkpoint check and fell back {steps} checkpoint(s) (natural 1).", { actor: actor.name, steps })
      : t("{actor} failed the checkpoint check and fell back to the previous checkpoint.", { actor: actor.name }));
  }

  return success;
}

async function renderFeatTrainingTab(sheet, actor, tab) {
  const sessions = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const targetSessions = getTargetSessions(actor);
  const goalIsManual = Number(actor.getFlag(MODULE_ID, "targetSessions")) > 0;
  const featCategory = actor.getFlag(MODULE_ID, "featCategory") ?? null;
  const featLinked = Boolean(actor.getFlag(MODULE_ID, "featUuid"));
  const featGranted = featLinked && hasLinkedFeat(actor);
  const checkpointCount = normalizeCheckpointCount(
    actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount()
  );
  const mainAbility = getMainAbility(actor);
  const abilityIsAuto = !actor.getFlag(MODULE_ID, "mainAbility");
  const trainingName =
    actor.getFlag(MODULE_ID, "trainingName") ?? DEFAULT_TRAINING_NAME;

  const remainingSessions = Math.max(targetSessions - sessions, 0);
  const percent = Math.min(100, Math.round((sessions / targetSessions) * 100));
  const completed = isTrainingComplete(actor, sessions, targetSessions, checkpointCount);
  const clearedCheckpoint = getClearedCheckpoint(actor, sessions, targetSessions, checkpointCount);
  const checkpointReady = isAtCheckpoint(sessions, targetSessions, checkpointCount, clearedCheckpoint);
  const checkpointDC = getCheckpointDC();
  const recoveryUntil = getRecoveryUntil(actor, sessions);

  const isGM = game.user.isGM;
  const nextCheckpoint = getNextBlockingCheckpoint(clearedCheckpoint, targetSessions, checkpointCount);
  const toNext = Math.max(nextCheckpoint - sessions, 0);
  const sessionsToNext = recoveryUntil && recoveryUntil >= nextCheckpoint ? Math.ceil(toNext / getRecoveryMultiplier()) : toNext;
  const goalNote = goalIsManual ? t("manual goal") : getAutoTarget(actor) ? t("automatic goal") : t("default goal");
  const abilityLabel = mainAbility ? (CONFIG.DND5E.abilities[mainAbility]?.abbreviation ?? mainAbility).toUpperCase() : "—";

  // Tek durum şeridi: öncelik sırasıyla tamamlandı > checkpoint > telafi.
  let banner = "";
  if (completed) {
    banner = `
      <div class="ft-banner ft-banner-complete">
        <i class="fas fa-award"></i>
        <div class="ft-banner-text"><strong>${t("Training complete")}</strong>
          <span>${featLinked ? (featGranted ? t("Feat granted.") : (isGM ? t("Grant it from the dashboard.") : t("Waiting for the GM to grant the feat."))) : t("No feat was linked.")}</span></div>
      </div>`;
  } else if (checkpointReady) {
    const final = sessions >= targetSessions;
    banner = `
      <div class="ft-banner ft-banner-checkpoint">
        <i class="fas fa-dice-d20"></i>
        <div class="ft-banner-text"><strong>${final ? t("Final checkpoint") : t("Checkpoint reached")}</strong>
          <span>${t("{ability} check, DC {dc}.", { ability: abilityLabel, dc: checkpointDC })} ${final ? t("Pass it to complete training.") : t("Pass it to keep training.")}</span></div>
        <button type="button" class="feat-training-checkpoint-roll"><i class="fas fa-dice-d20"></i> ${t("Roll")}</button>
      </div>`;
  } else if (recoveryUntil) {
    banner = `
      <div class="ft-banner ft-banner-recovery">
        <i class="fas fa-forward"></i>
        <div class="ft-banner-text"><strong>${t("Recovery")}</strong>
          <span>${t("Hours count x{multiplier} until {hours} h.", { multiplier: getRecoveryMultiplier(), hours: recoveryUntil })}</span></div>
      </div>`;
  }

  // Eğitimde feat yokken: sahibi (ya da GM) seçiciyi açar; oyuncunun isteği GM onayını bekler.
  const request = featLinked ? null : actor.getFlag(MODULE_ID, "request");
  const chooser = featLinked || !actor.isOwner ? "" : request
    ? `<div class="ft-banner ft-banner-request">
        <i class="fas fa-hourglass-half"></i>
        <div class="ft-banner-text"><strong>${t("Feat requested")}</strong>
          <span>${t("{feat}: waiting for the GM to approve.", { feat: escapeHtml(request.name) })}</span></div>
        <button type="button" class="feat-training-cancel-request">${t("Cancel request")}</button>
      </div>`
    : `<footer class="ft-actions">
        <button type="button" class="feat-training-choose"><i class="fas fa-book-open"></i> ${t("Choose a feat")}</button>
      </footer>`;

  if (isPlayerViewLimited()) {
    // Gizli mod: ilerleme gösterilmez, yalnızca checkpoint zarı.
    tab.innerHTML = `
      <div class="feat-training-content ft" lang="${activeLanguage()}">
        <header class="ft-header"><div class="ft-title"><span class="ft-eyebrow">${t("Feat Training")}</span><h2>${t("Checkpoint")}</h2></div></header>
        ${checkpointReady && !completed ? banner : `<div class="ft-banner"><i class="fas fa-check"></i><div class="ft-banner-text"><strong>${t("Nothing to roll")}</strong></div></div>`}
      </div>
    `;
  } else tab.innerHTML = `
    <div class="feat-training-content ft" lang="${activeLanguage()}">
      <header class="ft-header">
        <div class="ft-title">
          <span class="ft-eyebrow">${t("Feat Training")}</span>
          <h2>${featLinked ? escapeHtml(trainingName) : (actor.getFlag(MODULE_ID, "trainingName") ? escapeHtml(trainingName) : t("No feat in training"))}</h2>
        </div>
        ${featCategory ? `<span class="ft-badge">${categoryLabel(featCategory)}</span>` : ""}
      </header>


      <section class="ft-progress">
        <div class="ft-bar">
          <div class="ft-bar-fill" style="width: ${percent}%"></div>
          ${renderCheckpointMarkers(sessions, clearedCheckpoint, targetSessions, checkpointCount)}
        </div>
        <div class="ft-progress-meta">
          <span class="ft-percent">${percent}%</span>
          ${isGM ? `<span>${t("{hours} / {goal} hours", { hours: sessions, goal: targetSessions })} <em>· ${goalNote}</em></span>` : ""}
        </div>
      </section>

      <section class="ft-stats">
        ${isGM ? `
          <div class="ft-stat"><span class="ft-stat-value">${remainingSessions}</span><span class="ft-stat-label">${t("hours left")}</span></div>` : ""}
        <div class="ft-stat"><span class="ft-stat-value">${completed ? "—" : checkpointReady ? t("Now") : sessionsToNext}</span><span class="ft-stat-label">${completed ? t("all checkpoints passed") : checkpointReady ? t("checkpoint check") : t("hours to next checkpoint")}</span></div>
        <div class="ft-stat"><span class="ft-stat-value">${abilityLabel}</span><span class="ft-stat-label">${t("check · DC {dc}", { dc: checkpointDC })}${isGM && mainAbility && abilityIsAuto ? ` · ${t("from class")}` : ""}</span></div>
      </section>

      ${banner}
      ${chooser}

      ${isGM ? `
        <footer class="ft-actions">
          <button type="button" class="feat-training-open-dashboard" data-tooltip="${t("Manage all trainings")}"><i class="fas fa-table-list"></i> ${t("Open dashboard")}</button>
        </footer>` : ""}
    </div>
  `;

  tab.querySelector(".feat-training-checkpoint-roll")?.addEventListener("click", async event => {
    // Çift tıklama: aynı karakter için süren bir checkpoint zarı varsa yenisi açılmaz.
    const rollKey = getActorKey(actor);
    if (CHECKPOINT_ROLLS.has(rollKey)) return;
    CHECKPOINT_ROLLS.add(rollKey);
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await rollCheckpointFromTab();
    } finally {
      CHECKPOINT_ROLLS.delete(rollKey);
      button.disabled = false;
    }
  });

  async function rollCheckpointFromTab() {
    const ability = getMainAbility(actor);

    if (!ability) {
      ui.notifications.warn(t("Main Ability has not been set yet."));
      return;
    }

    const currentSessions = actor.getFlag(MODULE_ID, "sessions") ?? 0;
    const cleared = getClearedCheckpoint(actor, currentSessions, targetSessions, checkpointCount);

    if (!isAtCheckpoint(currentSessions, targetSessions, checkpointCount, cleared)) {
      ui.notifications.warn(t("This character is not currently at a checkpoint."));
      return;
    }

    await rollCheckpointAbilityCheck(actor, ability, targetSessions, checkpointCount);
    await renderFeatTrainingTab(sheet, actor, tab);
  }

  tab.querySelector(".feat-training-open-dashboard")?.addEventListener("click", () => openDashboard());
  tab.querySelector(".feat-training-choose")?.addEventListener("click", () => openFeatPicker(actor));
  tab.querySelector(".feat-training-cancel-request")?.addEventListener("click", () => actor.unsetFlag(MODULE_ID, "request"));
}

// Hedefe ulaşılınca: zar gerekiyorsa son checkpoint hatırlatılır; checkpoint yoksa ya da DC 0 ise
// eğitim doğrudan tamamlanır (Grant feat hazır).
async function announceReachedTarget(actor, checkpointCount) {
  if (checkpointCount > 0 && getCheckpointDC() > 0) {
    ui.notifications.info(t("{actor} reached the final checkpoint; pass its check to complete training.", { actor: actor.name }));
  } else await completeTraining(actor);
}

// Saat ekler: geçilmemiş checkpoint'te durur, telafi bölgesinde katlanır. Sekme ve dashboard kullanır.
async function addHours(actor, amount) {
  const targetSessions = getTargetSessions(actor);
  const checkpointCount = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  const current = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const cleared = getClearedCheckpoint(actor, current, targetSessions, checkpointCount);

  if (isAtCheckpoint(current, targetSessions, checkpointCount, cleared)) {
    ui.notifications.warn(t("{actor} must pass the checkpoint check before more hours can be added.", { actor: actor.name }));
    return;
  }

  const limit = getNextBlockingCheckpoint(cleared, targetSessions, checkpointCount);
  const gain = getProgressGain(current, amount, getRecoveryUntil(actor, current));
  // Eşiği aşmış ilerleme (ör. checkpoint sonradan açıldıysa) hiçbir zaman geriye gitmez.
  const next = Math.max(current, Math.min(current + gain, limit));

  const before = progressSnapshot(actor);
  await setSessions(actor, next, targetSessions, checkpointCount);
  await recordHistory(actor, "add", before, { amount });

  if (next >= targetSessions && current < targetSessions) {
    await announceReachedTarget(actor, checkpointCount);
  } else if (next < current + gain) {
    ui.notifications.info(t("{actor} reached a checkpoint at {hours} h; the remaining hours were not added.", { actor: actor.name, hours: next }));
  } else if (gain > amount) {
    ui.notifications.info(t("{actor} is recovering: {hours} hours counted as {counted}.", { actor: actor.name, hours: amount, counted: gain }));
  }
}

// Set hours penceresi. Kayıtlı "geçilen checkpoint" saatin ilerisindeyse (bozuk ya da saat düşürülmüş
// kayıt) bir onay kutusu çıkar: işaretlenirse geçilen checkpoint'ler saate göre yeniden hesaplanır.
async function askHoursWithRepair(current, offerRepair) {
  const repairField = offerRepair
    ? `<div class="form-group"><label class="checkbox"><input type="checkbox" name="repair"> ${t("Recalculate passed checkpoints from these hours")}</label>
       <p class="hint">${t("Passed checkpoints are saved ahead of the current hours. Check this to forget the ones beyond the hours entered.")}</p></div>`
    : "";
  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("Set hours") },
    content: `<div class="form-group"><label>${t("Hours")}</label><input type="number" name="amount" value="${current}" min="0" step="1" autofocus></div>${repairField}`,
    ok: {
      icon: "fas fa-check",
      label: t("Apply"),
      callback: (event, button) => ({ value: button.form.elements.amount.valueAsNumber, repair: Boolean(button.form.elements.repair?.checked) })
    },
    rejectClose: false
  });
  if (!result || !Number.isFinite(result.value) || result.value < 0) return null;
  return { value: Math.floor(result.value), repair: result.repair };
}

// Saat sayısını doğrudan yazar (GM kararı): değerin altındaki checkpoint'ler geçilmiş sayılır,
// değer tam bir checkpoint'teyse onun zarı yine istenir.
async function setHoursDialog(actor) {
  const targetSessions = getTargetSessions(actor);
  const checkpointCount = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  const current = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const stored = getStoredCleared(actor, current, targetSessions, checkpointCount);
  const answer = await askHoursWithRepair(current, stored > current);
  if (!answer) return;
  await setHours(actor, answer.value, { recalculate: answer.repair });
}

// recalculate: geçilen checkpoint'ler yazılan saate göre yeniden hesaplanır (saatin ilerisindekiler unutulur).
async function setHours(actor, value, { recalculate = false } = {}) {
  const targetSessions = getTargetSessions(actor);
  const checkpointCount = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  const current = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const stored = getStoredCleared(actor, current, targetSessions, checkpointCount);
  const answer = { value: Math.max(0, Math.floor(value)), repair: recalculate };

  const next = Math.min(answer.value, targetSessions);
  // Onay kutusu işaretliyse, saatin ilerisinde "geçilmiş" görünen checkpoint'ler unutulur ve saate kadar
  // olanlar (saat tam bir checkpoint'teyse o da) geçilmiş sayılır. Yoksa yalnızca saatin altındakiler eklenir.
  const cleared = answer.repair
    ? getCheckpointSessions(targetSessions, checkpointCount).filter(v => v <= next).pop() ?? 0
    : Math.max(stored, getCheckpointSessions(targetSessions, checkpointCount).filter(v => v < next).pop() ?? 0);
  const before = progressSnapshot(actor);
  await actor.update({
    [`flags.${MODULE_ID}.sessions`]: next,
    [`flags.${MODULE_ID}.clearedCheckpoint`]: cleared,
    ...(getRecoveryUntil(actor, next) ? {} : { [`flags.${MODULE_ID}.-=recoveryUntil`]: null })
  });
  await recordHistory(actor, "set", before);

  if (next >= targetSessions && current < targetSessions) {
    await announceReachedTarget(actor, checkpointCount);
  } else ui.notifications.info(t("{actor}'s hours were set to {hours}.", { actor: actor.name, hours: next }));
}

async function goalDialog(actor) {
  const autoGoal = getAutoTarget(actor);
  const choice = await askGoal(getTargetSessions(actor), autoGoal);
  if (choice === null) return;
  const amount = choice === "auto" ? autoGoal : choice;
  const current = actor.getFlag(MODULE_ID, "sessions") ?? 0;

  // Checkpoint konumları hedefe bağlı; geçilmiş checkpoint yeniden türetilir.
  await actor.update({
    ...(choice === "auto"
      ? { [`flags.${MODULE_ID}.-=targetSessions`]: null }
      : { [`flags.${MODULE_ID}.targetSessions`]: amount }),
    [`flags.${MODULE_ID}.sessions`]: Math.min(current, amount),
    [`flags.${MODULE_ID}.-=clearedCheckpoint`]: null,
    [`flags.${MODULE_ID}.-=recoveryUntil`]: null
  });
  ui.notifications.info(choice === "auto"
    ? t("{actor}'s target was set to {hours} hours (automatic).", { actor: actor.name, hours: amount })
    : t("{actor}'s target was set to {hours} hours.", { actor: actor.name, hours: amount }));
}

// Eğitimi tamamen kaldırır: saat, hedef ve feat bağı silinir (karaktere zaten verilmiş feat'e dokunmaz).
async function removeTraining(actor) {
  const name = actor.getFlag(MODULE_ID, "trainingName") ?? DEFAULT_TRAINING_NAME;
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: t("Remove Training") },
    content: `<p>${t("Remove <b>{feat}</b> training from <b>{actor}</b>? The hours and the feat link are cleared. A feat the character already has is not touched.", { feat: escapeHtml(name), actor: escapeHtml(actor.name) })}</p>`,
    no: { default: true },
    rejectClose: false
  });
  if (!ok) return;
  await resetTraining(actor);
  ui.notifications.info(t("{actor}'s training was removed.", { actor: actor.name }));
}

// Yanlış verilen feat'i karakterden siler. dnd5e'nin kendi silme penceresi kullanılır, böylece feat'in
// advancement'ı (ör. yetenek artışı) için dnd5e'nin geri alma akışı devreye girebilir.
async function undoGrant(actor) {
  const item = actor.items.get(actor.getFlag(MODULE_ID, "lastGranted")?.itemId ?? "");
  if (!item) return ui.notifications.warn(t("The granted feat is no longer on the character."));
  // Advancement'lı feat'te dnd5e kendi onay penceresini açar; kayıt, eşya silinince deleteItem kancasında temizlenir.
  await item.deleteDialog();
}

async function resetDialog(actor) {
  const confirmReset = await foundry.applications.api.DialogV2.confirm({
    window: { title: t("Reset Training") },
    content: `<p>${t("Reset training progress for <b>{actor}</b>?", { actor: escapeHtml(actor.name) })}</p>`,
    no: { default: true },
    rejectClose: false
  });
  if (!confirmReset) return;
  const targetSessions = getTargetSessions(actor);
  const checkpointCount = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  const before = progressSnapshot(actor);
  await setSessions(actor, 0, targetSessions, checkpointCount, { resetCleared: true });
  await recordHistory(actor, "reset", before);
}

// ---------------- Marifet seçici ----------------
// Compendium'lardaki feat'leri arama ve süzgeçlerle listeler. GM seçince eğitim doğrudan başlar;
// oyuncu seçince karakterde bir istek kaydı oluşur ve GM gösterge panelinden onaylar ya da reddeder.
let featPicker = null;

// Kullanıcının görebildiği Item paketlerindeki feat'ler (Foundry dizini kendisi önbelleğe alır).
// GM "pickerPacks" ayarıyla paketleri sınırlayabilir (boş liste = hepsi); all: ayarı yok sayar.
async function loadFeatIndex({ all = false } = {}) {
  const fields = ["system.type.value", "system.type.subtype", "system.requirements", "system.identifier", "system.prerequisites.repeatable"];
  const allowed = all ? [] : game.settings.get(MODULE_ID, "pickerPacks") ?? [];
  const feats = [];
  for (const pack of game.packs) {
    if (pack.documentName !== "Item" || !pack.visible) continue;
    if (allowed.length && !allowed.includes(pack.collection)) continue;
    // Aynı adlı paketler ("Feats", "Character Options") ait oldukları kitapla ayırt edilir.
    const owner = pack.metadata.packageType === "system" ? game.system.title : game.modules.get(pack.metadata.packageName)?.title;
    const source = owner && owner !== pack.title ? `${pack.title} (${owner})` : pack.title;
    const index = await pack.getIndex({ fields });
    for (const entry of index) {
      if (entry.type !== "feat" || entry.system?.type?.value !== "feat") continue;
      feats.push({
        uuid: entry.uuid, name: entry.name, img: entry.img,
        category: entry.system.type.subtype || "",
        requirements: entry.system.requirements || "",
        identifier: entry.system.identifier || "",
        repeatable: Boolean(entry.system.prerequisites?.repeatable),
        pack: pack.collection, source
      });
    }
  }
  return feats.sort((a, b) => a.name.localeCompare(b.name, activeLanguage()));
}

function featPickerHtml(actor, feats) {
  const known = feat => !feat.repeatable && actor.items.some(i => i.type === "feat"
    && ((feat.identifier && i.system?.identifier === feat.identifier) || i.name === feat.name));
  const option = (value, label) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`;
  const categories = [...new Set(feats.map(f => f.category).filter(Boolean))];
  const sources = [...new Map(feats.map(f => [f.pack, f.source])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const rows = feats.map(feat => {
    const has = known(feat);
    return `<div class="ftp-row" data-uuid="${feat.uuid}" data-name="${escapeHtml(feat.name.toLocaleLowerCase())}" data-category="${escapeHtml(feat.category)}" data-pack="${escapeHtml(feat.pack)}">
      <img src="${escapeHtml(feat.img ?? "icons/svg/book.svg")}" alt="">
      <div class="ftp-main">
        <a data-act="view">${escapeHtml(feat.name)}</a>
        <small>${[feat.category ? categoryLabel(feat.category) : "", escapeHtml(feat.requirements), escapeHtml(feat.source)].filter(Boolean).join(" · ")}</small>
      </div>
      <button type="button" data-act="pick" class="ftd-btn ${has ? "" : "ftd-btn-primary"}" ${has ? "disabled" : ""}>${has ? t("Already known") : game.user.isGM ? t("Start training") : t("Request")}</button>
    </div>`;
  }).join("");
  return `<div class="ftp" lang="${activeLanguage()}">
    <div class="ftp-filters">
      <input type="search" name="q" placeholder="${t("Search feats")}" autofocus>
      <select name="category">${option("", t("All categories"))}${categories.map(c => option(c, categoryLabel(c))).join("")}</select>
      <select name="source">${option("", t("All sources"))}${sources.map(([id, title]) => option(id, title)).join("")}</select>
      ${game.user.isGM ? `<button type="button" data-act="sources" class="ftd-btn" data-tooltip="${t("Choose which compendiums feats are listed from")}"><i class="fas fa-gear"></i></button>` : ""}
    </div>
    <div class="ftp-list">${rows}</div>
    <p class="ftp-empty" ${feats.length ? "hidden" : ""}>${t("No feats match.")}</p>
  </div>`;
}

async function openFeatPicker(actor) {
  if (!actor?.isOwner) return;
  if (actor.getFlag(MODULE_ID, "featUuid")) return ui.notifications.warn(t("{actor} already has a feat in training.", { actor: actor.name }));
  await featPicker?.close();
  const feats = (await loadFeatIndex())
    .filter(feat => feat.category !== "epicBoon" || game.settings.get(MODULE_ID, "allowEpicBoon"));
  featPicker = new foundry.applications.api.DialogV2({
    classes: ["ftd-dialog", "ftp-dialog"],
    window: { title: t("Choose a feat for {actor}", { actor: actor.name }), icon: "fas fa-book-open", resizable: true },
    position: { width: Math.min(640, window.innerWidth - 60), height: Math.min(720, window.innerHeight - 80) },
    content: featPickerHtml(actor, feats),
    buttons: [{ action: "close", label: t("Close"), default: true }]
  });
  await featPicker.render({ force: true });
  const root = featPicker.element.querySelector(".ftp");

  const applyFilters = () => {
    const query = root.querySelector('[name="q"]').value.trim().toLocaleLowerCase();
    const category = root.querySelector('[name="category"]').value;
    const source = root.querySelector('[name="source"]').value;
    let shown = 0;
    for (const row of root.querySelectorAll(".ftp-row")) {
      const visible = (!query || row.dataset.name.includes(query))
        && (!category || row.dataset.category === category)
        && (!source || row.dataset.pack === source);
      row.hidden = !visible;
      if (visible) shown++;
    }
    root.querySelector(".ftp-empty").hidden = shown > 0;
  };
  root.querySelector(".ftp-filters").addEventListener("input", applyFilters);
  root.querySelector('[data-act="sources"]')?.addEventListener("click", () => choosePickerPacks(actor));
  // Arama kutusunda Enter pencereyi kapatmasın.
  root.querySelector('[name="q"]').addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });

  root.querySelector(".ftp-list").addEventListener("click", async event => {
    const row = event.target.closest(".ftp-row");
    const act = event.target.closest("[data-act]")?.dataset.act;
    if (!row || !act) return;
    const item = await fromUuid(row.dataset.uuid);
    if (!item) return ui.notifications.warn(t("The linked feat could not be found."));
    if (act === "view") return item.sheet.render(true);
    if (game.user.isGM) {
      if (await linkFeat(actor, item)) featPicker.close();
      return;
    }
    await actor.setFlag(MODULE_ID, "request", { uuid: item.uuid, name: item.name, userId: game.user.id });
    ui.notifications.info(t("Your request for {feat} was sent to the GM.", { feat: item.name }));
    featPicker.close();
  });
  return featPicker;
}

// GM: seçicinin hangi compendium'ları listeleyeceğini seçer (otomasyon paketlerini ayıklamak için).
async function choosePickerPacks(actor) {
  const packs = new Map();
  for (const feat of await loadFeatIndex({ all: true })) {
    const entry = packs.get(feat.pack) ?? { title: feat.source, count: 0 };
    entry.count++;
    packs.set(feat.pack, entry);
  }
  const allowed = game.settings.get(MODULE_ID, "pickerPacks") ?? [];
  const boxes = [...packs.entries()].sort((a, b) => a[1].title.localeCompare(b[1].title)).map(([id, pack]) =>
    `<label class="ftp-pack"><input type="checkbox" name="pack" value="${escapeHtml(id)}" ${!allowed.length || allowed.includes(id) ? "checked" : ""}> ${escapeHtml(pack.title)} <small>(${pack.count})</small></label>`).join("");
  const chosen = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("Feat sources") },
    content: `<p class="hint">${t("Feats are listed from the ticked compendiums, for players too. Untick all to list every compendium.")}</p><div class="ftp-packs">${boxes}</div>`,
    ok: { icon: "fas fa-check", label: t("Save"), callback: (event, button) => [...button.form.querySelectorAll('input[name="pack"]:checked')].map(input => input.value) },
    rejectClose: false
  });
  if (!chosen) return;
  await game.settings.set(MODULE_ID, "pickerPacks", chosen.length === packs.size ? [] : chosen);
  return openFeatPicker(actor);
}

// GM: oyuncunun isteğini onaylar (eğitim başlar) ya da reddeder.
async function approveRequest(actor) {
  const request = actor.getFlag(MODULE_ID, "request");
  const item = await fromUuid(request?.uuid ?? "");
  if (!item) {
    await actor.unsetFlag(MODULE_ID, "request");
    return ui.notifications.warn(t("The requested feat could not be found; the request was removed."));
  }
  await linkFeat(actor, item);
}

async function declineRequest(actor) {
  const request = actor.getFlag(MODULE_ID, "request");
  await actor.unsetFlag(MODULE_ID, "request");
  if (request) ui.notifications.info(t("{actor}'s request for {feat} was declined.", { actor: actor.name, feat: request.name }));
}

// ---------------- GM dashboard ----------------
let dashboard = null;

// Tüm karakterler (eğitimi başlamamış olanlar da "No feat" satırı olarak görünür).
function playerCharacters() {
  return game.actors.filter(a => a.type === "character");
}

function hiddenActorIds() {
  return new Set(game.settings.get(MODULE_ID, "hiddenActors") ?? []);
}

function ownerNames(actor) {
  return game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER")).map(u => u.name);
}

// GM: dashboard tablosunda hangi karakterlerin görüneceğini seçer.
async function chooseVisibleActors() {
  const hidden = hiddenActorIds();
  const actors = playerCharacters().sort((a, b) => a.name.localeCompare(b.name));
  const boxes = actors.map(actor => {
    const owners = ownerNames(actor);
    return `<label class="ftd-pick">
      <input type="checkbox" name="actor" value="${actor.id}" data-owned="${owners.length ? 1 : 0}" ${hidden.has(actor.id) ? "" : "checked"}>
      <img src="${actor.img}" alt="">
      <span>${escapeHtml(actor.name)}</span>
      <small>${owners.length ? escapeHtml(owners.join(", ")) : t("No player")}</small>
    </label>`;
  }).join("");
  const content = `<div class="ftd-picks-tools">
      <button type="button" data-pick="all">${t("All")}</button>
      <button type="button" data-pick="owned">${t("Only player-owned")}</button>
      <button type="button" data-pick="none">${t("None")}</button>
    </div>
    <div class="ftd-picks">${boxes}</div>`;
  const chosen = await foundry.applications.api.DialogV2.prompt({
    classes: ["ftd-dialog-picks"],
    window: { title: t("Characters in the table") },
    content,
    ok: { icon: "fas fa-check", label: t("Save"), callback: (event, button) =>
      [...button.form.querySelectorAll('input[name="actor"]')].filter(input => !input.checked).map(input => input.value) },
    render: (event, dialog) => {
      const root = dialog.element;
      root.querySelectorAll("[data-pick]").forEach(btn => btn.addEventListener("click", () => {
        root.querySelectorAll('input[name="actor"]').forEach(input => {
          input.checked = btn.dataset.pick === "all" || (btn.dataset.pick === "owned" && input.dataset.owned === "1");
        });
      }));
    },
    rejectClose: false
  });
  if (!chosen) return;
  await game.settings.set(MODULE_ID, "hiddenActors", chosen);
}

// GM: seçilen karakterlerin hepsine aynı saati ekler (grup hâlinde geçen downtime).
// Zarını bekleyen karakter seçilemez; her karakter kendi checkpoint ve telafi kuralına göre ilerler.
async function addHoursToGroup() {
  const rows = trainingRows().filter(r => r.linked && !r.completed).sort((a, b) => a.actor.name.localeCompare(b.actor.name));
  if (!rows.some(r => !r.ready)) return ui.notifications.warn(t("No training can take hours right now."));
  const boxes = rows.map(r => `<label class="ftd-pick">
      <input type="checkbox" name="actor" value="${r.actor.id}" ${r.ready ? "disabled" : "checked"}>
      <img src="${r.actor.img}" alt="">
      <span>${escapeHtml(r.actor.name)}</span>
      <small>${r.ready ? t("waiting for a checkpoint check") : t("{hours} / {goal} h", { hours: r.sessions, goal: r.target })}</small>
    </label>`).join("");
  const content = `<div class="form-group"><label>${t("Hours")}</label><input type="number" name="amount" value="4" min="1" step="1" autofocus></div>
    <div class="ftd-picks-tools">
      <button type="button" data-pick="all">${t("All")}</button>
      <button type="button" data-pick="none">${t("None")}</button>
    </div>
    <div class="ftd-picks">${boxes}</div>`;
  const answer = await foundry.applications.api.DialogV2.prompt({
    classes: ["ftd-dialog-picks"],
    window: { title: t("Add hours to group") },
    content,
    ok: { icon: "fas fa-plus", label: t("Add hours"), callback: (event, button) => ({
      amount: button.form.elements.amount.valueAsNumber,
      ids: [...button.form.querySelectorAll('input[name="actor"]:checked')].map(input => input.value)
    }) },
    render: (event, dialog) => {
      const root = dialog.element;
      root.querySelectorAll("[data-pick]").forEach(btn => btn.addEventListener("click", () => {
        root.querySelectorAll('input[name="actor"]:not(:disabled)').forEach(input => { input.checked = btn.dataset.pick === "all"; });
      }));
    },
    rejectClose: false
  });
  if (!answer || !Number.isFinite(answer.amount) || answer.amount < 1) return;
  const amount = Math.floor(answer.amount);
  for (const id of answer.ids) {
    const actor = game.actors.get(id);
    if (actor) await addHours(actor, amount);
  }
}

function trainingRows() {
  const hidden = hiddenActorIds();
  return playerCharacters()
    .filter(a => !hidden.has(a.id))
    .map(actor => {
      const sessions = actor.getFlag(MODULE_ID, "sessions") ?? 0;
      const target = getTargetSessions(actor);
      const count = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
      const cleared = getClearedCheckpoint(actor, sessions, target, count);
      const linked = Boolean(actor.getFlag(MODULE_ID, "featUuid"));
      return {
        actor, sessions, target, count, cleared, linked,
        completed: linked && isTrainingComplete(actor, sessions, target, count),
        ready: linked && isAtCheckpoint(sessions, target, count, cleared),
        recovery: linked ? getRecoveryUntil(actor, sessions) : null,
        granted: linked && hasLinkedFeat(actor),
        undoItem: actor.items.get(actor.getFlag(MODULE_ID, "lastGranted")?.itemId ?? ""),
        ahead: linked && getStoredCleared(actor, sessions, target, count) > sessions,
        request: linked ? null : actor.getFlag(MODULE_ID, "request") ?? null,
        percent: Math.min(100, Math.round((sessions / target) * 100))
      };
    })
    .sort((a, b) => (Boolean(b.request) - Boolean(a.request)) || (b.linked - a.linked) || (b.completed - a.completed) || (b.ready - a.ready)
      || (b.percent - a.percent) || a.actor.name.localeCompare(b.actor.name));
}

function statusChip(r) {
  if (r.request) return `<span class="ftd-chip ftd-done">${t("Requested")}</span>`;
  if (!r.linked) return `<span class="ftd-chip ftd-muted">${t("No feat")}</span>`;
  if (r.completed) return r.granted ? `<span class="ftd-chip ftd-ok">${t("Feat granted")}</span>` : `<span class="ftd-chip ftd-done">${t("Complete")}</span>`;
  if (r.ready) return `<span class="ftd-chip ftd-check">${t("Checkpoint")}</span>`;
  if (r.recovery) return `<span class="ftd-chip ftd-recover">${t("Recovery x{multiplier}", { multiplier: getRecoveryMultiplier() })}</span>`;
  return `<span class="ftd-chip">${t("Training")}</span>`;
}

function actionButton(act, icon, label, tip, { disabled = false, danger = false, primary = false, iconOnly = false } = {}) {
  const cls = ["ftd-btn", danger ? "ftd-btn-danger" : "", primary ? "ftd-btn-primary" : "", iconOnly ? "ftd-btn-icon" : ""].join(" ").trim();
  const tooltip = iconOnly ? `${label}: ${tip}` : tip;
  return `<button type="button" data-act="${act}" data-tooltip="${tooltip}" aria-label="${label}" class="${cls}" ${disabled ? "disabled" : ""}><i class="fas fa-${icon}"></i>${iconOnly ? "" : ` ${label}`}</button>`;
}

function dashboardHtml() {
  const rows = trainingRows();
  const hiddenCount = playerCharacters().length - rows.length;
  const count = fn => rows.filter(fn).length;
  const stat = (value, label) => `<span class="${value ? "" : "ftd-zero"}"><strong>${value}</strong> ${label}</span>`;
  const summary = `<div class="ftd-summary">
    ${stat(count(r => r.linked && !r.completed), t("training"))}
    ${stat(count(r => r.ready), t("at checkpoint"))}
    ${stat(count(r => r.completed && !r.granted), t("ready to grant"))}
    ${stat(count(r => !r.linked), t("without a feat"))}
    ${stat(count(r => r.request), t("requests"))}
    <span class="ftd-summary-end">
      ${hiddenCount ? `<small>${t("{count} hidden", { count: hiddenCount })}</small>` : ""}
      <button type="button" data-act="group" class="ftd-btn" data-tooltip="${t("Add the same hours to several characters at once")}"><i class="fas fa-user-clock"></i> ${t("Add hours to group")}</button>
      <button type="button" data-act="visible" class="ftd-btn"><i class="fas fa-users"></i> ${t("Characters")}</button>
    </span>
  </div>`;
  if (!rows.length) return `${summary}<p class="ftd-empty">${hiddenCount ? t("Every character is hidden.") : t("No player characters found.")}</p>`;
  const body = rows.map(r => {
    const name = r.actor.getFlag(MODULE_ID, "trainingName") ?? DEFAULT_TRAINING_NAME;
    const category = r.actor.getFlag(MODULE_ID, "featCategory");
    const noFeat = !r.linked;
    const grant = r.completed && !r.granted ? actionButton("grant", "award", t("Grant feat"), t("The player chooses the feat's options when online (Shift-click: you choose)"), { primary: true }) : "";
    const rowClass = r.ready ? "ftd-row-check" : r.request || (r.completed && !r.granted) ? "ftd-row-done" : "";
    // Eğitimi olmayan karakter: oyuncunun isteği varsa onay/ret, yoksa GM listeden seçebilir.
    const start = !noFeat ? "" : r.request
      ? actionButton("approve", "check", t("Approve"), t("Start this training"), { primary: true })
        + actionButton("decline", "xmark", t("Decline"), t("Remove the request"), { danger: true })
      : actionButton("choose", "book-open", t("Choose feat"), t("Pick a feat from the list"));
    return `<tr data-actor="${r.actor.id}" class="${rowClass}">
      <td class="ftd-name"><img src="${r.actor.img}" alt=""><a data-act="sheet">${escapeHtml(r.actor.name)}</a></td>
      <td>${noFeat ? (r.request
        ? `${escapeHtml(r.request.name)} <small>${t("requested by {player}", { player: escapeHtml(game.users.get(r.request.userId)?.name ?? "?") })}</small>`
        : `<span class="ftd-drop">${t("Drop a feat here")}</span>`)
        : escapeHtml(name) + (category ? " <small>" + categoryLabel(category) + "</small>" : "")}</td>
      <td class="ftd-progress">${noFeat ? "—" : `
        <div class="ft-bar"><div class="ft-bar-fill" style="width: ${r.percent}%"></div>${renderCheckpointMarkers(r.sessions, r.cleared, r.target, r.count)}</div>
        <small>${t("{hours} / {goal} h", { hours: r.sessions, goal: r.target })} · ${r.percent}%</small>
        ${r.ahead ? `<small class="ftd-warn" data-tooltip="${t("Passed checkpoints are saved ahead of the hours. Use Set hours and tick the recalculate option to repair.")}"><i class="fas fa-triangle-exclamation"></i> ${t("checkpoints ahead of hours")}</small>` : ""}`}
      </td>
      <td>${statusChip(r)}</td>
      <td class="ftd-actions"><div class="ftd-btns">
        ${grant}
        ${start}
        ${noFeat ? "" : actionButton("add", "plus", t("Add hours"), t("Add the hours the character trained"), { primary: !grant })}
        ${noFeat ? "" : `<span class="ftd-btn-group">
          ${actionButton("set", "pen-to-square", t("Set hours"), t("Write the total hours directly"), { iconOnly: true })}
          ${actionButton("goal", "bullseye", t("Goal"), t("Change the target hours"), { iconOnly: true })}
          ${actionButton("history", "clock-rotate-left", t("History"), t("See this training's changes and undo the last one"), { iconOnly: true })}
          ${actionButton("reset", "rotate-left", t("Reset"), t("Set the hours back to 0 (keeps the feat)"), { danger: true, iconOnly: true })}
          ${actionButton("unlink", "link-slash", t("Remove"), t("Remove this training completely (hours and feat)"), { danger: true, iconOnly: true })}
        </span>`}
        ${r.undoItem ? actionButton("undo", "trash", t("Undo grant"), t("Delete the granted {feat} from the character", { feat: escapeHtml(r.undoItem.name) }), { danger: true, iconOnly: true }) : ""}
      </div></td>
    </tr>`;
  }).join("");
  return `${summary}<table class="ftd-table"><thead><tr><th>${t("Character")}</th><th>${t("Feat")}</th><th>${t("Progress")}</th><th>${t("Status")}</th><th>${t("Actions")}</th></tr></thead><tbody>${body}</tbody></table>`;
}

const DASHBOARD_ACTIONS = {
  add: async actor => {
    const amount = await askSessionAmount(t("How many hours were trained?"), 4);
    if (amount !== null) await addHours(actor, amount);
  },
  set: setHoursDialog,
  goal: goalDialog,
  reset: resetDialog,
  history: historyDialog,
  unlink: removeTraining,
  undo: undoGrant,
  grant: (actor, event) => grantFeat(actor, { here: event?.shiftKey }),
  choose: openFeatPicker,
  approve: approveRequest,
  decline: declineRequest
};

function wireDashboard(root) {
  root.querySelector('[data-act="visible"]')?.addEventListener("click", chooseVisibleActors);
  root.querySelector('[data-act="group"]')?.addEventListener("click", addHoursToGroup);
  root.querySelectorAll("tr[data-actor]").forEach(row => {
    const actor = game.actors.get(row.dataset.actor);
    row.querySelector('[data-act="sheet"]')?.addEventListener("click", () => actor.sheet.render(true));
    for (const [act, handler] of Object.entries(DASHBOARD_ACTIONS)) {
      row.querySelector(`button[data-act="${act}"]`)?.addEventListener("click", event => handler(actor, event));
    }
    // Feat sürükle-bırak: bir feat'i satırın üstüne bırakmak eğitimi başlatır.
    row.addEventListener("dragover", event => { event.preventDefault(); row.classList.add("ftd-over"); });
    row.addEventListener("dragleave", () => row.classList.remove("ftd-over"));
    row.addEventListener("drop", async event => {
      row.classList.remove("ftd-over");
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      if (data?.type !== "Item") return;
      event.preventDefault();
      event.stopPropagation();
      await linkFeat(actor, await fromUuid(data.uuid));
    });
  });
}

function refreshDashboard() {
  const content = dashboard?.element?.querySelector(".ftd-trainings");
  if (!content) return;
  content.innerHTML = dashboardHtml();
  wireDashboard(content);
}

// ---------------- Dashboard: ayarlar sekmesi ----------------
// Modül ayarları Foundry'nin ayar penceresinde değil, dashboard'ın Settings sekmesinde yönetilir.
// Ad, ipucu ve varsayılan değerler ayar kaydından okunur (init kancasında).
const SETTING_GROUPS = [
  { title: L("Language"), items: [{ key: "language", type: "select", choices: () => ({ auto: t("Automatic (Foundry language)"), ...LANGUAGE_NAMES }) }] },
  { title: L("Visibility"), items: [{ key: "showToPlayers", type: "bool" }] },
  { title: L("Checkpoints"), items: [{ key: "checkpointDC", type: "number", min: 0 }, { key: "defaultCheckpointCount", type: "number", min: 0 }] },
  { title: L("Failure and recovery"), items: [
    { key: "recoveryEnabled", type: "bool" },
    { key: "recoveryMultiplier", type: "number", min: 1, step: 0.5 },
    { key: "naturalOneSteps", type: "number", min: 1 }
  ] },
  { title: L("Goals (hours)"), items: [
    { key: "goalOriginHours", type: "number", min: 1 },
    { key: "goalFightingStyleHours", type: "number", min: 1 },
    { key: "goalGeneralHours", type: "number", min: 1 },
    { key: "allowEpicBoon", type: "bool" }
  ] }
];

function settingDef(key) {
  return game.settings.settings.get(`${MODULE_ID}.${key}`);
}

function settingsHtml() {
  const groups = SETTING_GROUPS.map(group => {
    const items = group.items.map(item => {
      const def = settingDef(item.key);
      const value = game.settings.get(MODULE_ID, item.key);
      const text = `<span class="ftd-set-text"><strong>${escapeHtml(t(def.name))}</strong><small>${escapeHtml(def.hint ? t(def.hint) : "")}</small></span>`;
      const input = item.type === "bool"
        ? `<input type="checkbox" name="${item.key}" ${value ? "checked" : ""}>`
        : item.type === "select"
          ? `<select name="${item.key}">${Object.entries(item.choices()).map(([id, label]) => `<option value="${id}" ${id === value ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>`
          : `<input type="number" name="${item.key}" value="${value}" min="${item.min ?? 0}" step="${item.step ?? 1}">`;
      return `<label class="ftd-set ftd-set-${item.type}">${item.type === "bool" ? input + text : text + input}</label>`;
    }).join("");
    return `<section class="ftd-set-group"><h3>${t(group.title)}</h3>${items}</section>`;
  }).join("");
  return `${groups}<footer class="ftd-set-footer"><span class="ftd-saved" hidden><i class="fas fa-check"></i> ${t("Saved")}</span><button type="button" data-act="defaults"><i class="fas fa-rotate-left"></i> ${t("Reset to defaults")}</button></footer>`;
}

function wireSettings(root) {
  const flash = () => {
    const mark = root.querySelector(".ftd-saved");
    if (!mark) return;
    mark.hidden = false;
    clearTimeout(flash.timer);
    flash.timer = setTimeout(() => { mark.hidden = true; }, 1500);
  };
  const apply = async (key, value) => {
    await game.settings.set(MODULE_ID, key, value);
    flash();
    refreshDashboard();
    // Açık karakter sayfaları yeni kurallara göre yenilenir (DC, hedefler vb.).
    rerenderActorSheets();
  };

  root.addEventListener("change", async event => {
    const input = event.target;
    const item = SETTING_GROUPS.flatMap(g => g.items).find(i => i.key === input.name);
    if (!item) return;
    if (item.type === "bool") return apply(item.key, input.checked);
    if (item.type === "select") {
      // Dil ayarı kendi onChange'inde dashboard'u yeniden açar; burada ayrıca yenilemeye gerek yok.
      if (item.key === "language") return game.settings.set(MODULE_ID, item.key, input.value);
      return apply(item.key, input.value);
    }
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < (item.min ?? 0)) {
      input.value = game.settings.get(MODULE_ID, item.key);
      return ui.notifications.warn(t("{setting}: enter a number of at least {min}.", { setting: t(settingDef(item.key).name), min: item.min ?? 0 }));
    }
    return apply(item.key, value);
  });

  root.querySelector('[data-act="defaults"]')?.addEventListener("click", async () => {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Reset to defaults") },
      content: `<p>${t("Reset every Feat Training rule to its default value? The language is kept.")}</p>`,
      no: { default: true },
      rejectClose: false
    });
    if (!ok) return;
    for (const { key } of SETTING_GROUPS.flatMap(g => g.items)) {
      if (key !== "language") await game.settings.set(MODULE_ID, key, settingDef(key).default);
    }
    root.innerHTML = settingsHtml();
    wireSettings(root);
    refreshDashboard();
  });
}

let dashboardTab = "trainings";

function dashboardShell() {
  const tab = (id, icon, label) => `<a data-tab="${id}" class="${dashboardTab === id ? "active" : ""}"><i class="fas fa-${icon}"></i> ${label}</a>`;
  return `<div class="ftd" lang="${activeLanguage()}">
    <nav class="ftd-tabs">${tab("trainings", "table-list", t("Trainings"))}${tab("settings", "sliders", t("Settings"))}</nav>
    <div class="ftd-panel ftd-trainings ${dashboardTab === "trainings" ? "active" : ""}">${dashboardHtml()}</div>
    <div class="ftd-panel ftd-settings ${dashboardTab === "settings" ? "active" : ""}">${settingsHtml()}</div>
  </div>`;
}

function wireTabs(root) {
  root.querySelectorAll(".ftd-tabs a").forEach(link => link.addEventListener("click", () => {
    dashboardTab = link.dataset.tab;
    root.querySelectorAll(".ftd-tabs a").forEach(a => a.classList.toggle("active", a === link));
    root.querySelector(".ftd-trainings").classList.toggle("active", dashboardTab === "trainings");
    root.querySelector(".ftd-settings").classList.toggle("active", dashboardTab === "settings");
  }));
}

async function openDashboard() {
  if (!game.user.isGM) return ui.notifications.warn(t("Feat Training: only the GM can open the dashboard."));
  if (dashboard?.rendered) return dashboard.bringToFront();
  dashboard = new foundry.applications.api.DialogV2({
    classes: ["ftd-dialog"],
    window: { title: t("Feat Training — Dashboard"), icon: "fas fa-graduation-cap", resizable: true },
    // Sabit bir yükseklik: içerik taşınca ilgili sekme kendi içinde kaydırılır.
    position: { width: Math.min(1240, window.innerWidth - 60), height: Math.min(820, window.innerHeight - 80) },
    content: dashboardShell(),
    buttons: [{ action: "close", label: t("Close"), default: true }]
  });
  await dashboard.render({ force: true });
  const root = dashboard.element.querySelector(".ftd");
  wireDashboard(root.querySelector(".ftd-trainings"));
  wireSettings(root.querySelector(".ftd-settings"));
  wireTabs(root);
  return dashboard;
}

async function reopenDashboard() {
  await dashboard?.close();
  return openDashboard();
}

// Ayarlar Foundry'nin ayar penceresinde görünmez; oradan dashboard açılır.
class FeatTrainingDashboardMenu extends foundry.applications.api.ApplicationV2 {
  async render() {
    openDashboard();
    return this;
  }
}

Hooks.on("updateActor", (actor, changes) => {
  if (dashboard?.rendered && foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`)) refreshDashboard();
});
// Oyuncu bir marifet isteyince aktif GM'e haber verilir.
Hooks.on("updateActor", (actor, changes, options, userId) => {
  const request = foundry.utils.getProperty(changes, `flags.${MODULE_ID}.request`);
  if (!request?.uuid || !game.users.activeGM?.isSelf || userId === game.user.id) return;
  ui.notifications.info(t("{actor} asks to train {feat}. Approve it in the dashboard.", { actor: actor.name, feat: request.name }));
});
Hooks.on("createItem", () => { if (dashboard?.rendered) refreshDashboard(); });
Hooks.on("deleteItem", item => {
  // Verilen feat silindiyse (Undo grant ya da elle) "son verilen feat" kaydı da temizlenir.
  const actor = item.parent;
  if (game.user.isGM && actor?.getFlag?.(MODULE_ID, "lastGranted")?.itemId === item.id) actor.unsetFlag(MODULE_ID, "lastGranted");
  if (dashboard?.rendered) refreshDashboard();
});

Hooks.on("getSceneControlButtons", controls => {
  const tokens = controls.tokens;
  if (!game.user.isGM || !tokens?.tools) return;
  tokens.tools.featTrainingDashboard = {
    name: "featTrainingDashboard", title: t("Feat Training Dashboard"), icon: "fas fa-graduation-cap",
    order: Object.keys(tokens.tools).length, button: true, visible: true, onChange: () => openDashboard()
  };
});

Hooks.once("ready", () => {
  game.modules.get(MODULE_ID).api = API;
  game.socket.on(SOCKET_NAME, onGrantRequest);
});

// ---------------- Makro ve modül API'si ----------------
// game.modules.get("feat-training").api altındaki adlar kalıcıdır (README'de belgeli, test zorlar).
// Karakter; Actor belgesi, kimliği ya da UUID'si olarak verilebilir.
function resolveActor(ref) {
  const actor = ref instanceof Actor ? ref : game.actors.get(ref) ?? (typeof ref === "string" && ref.includes(".") ? fromUuidSync(ref) : null);
  if (!(actor instanceof Actor)) throw new Error(`${MODULE_ID} | actor not found: ${ref}`);
  return actor;
}

// Eğitimin salt okunur özeti; karakterde eğitim yoksa feat null gelir.
function getTraining(ref) {
  const actor = resolveActor(ref);
  const hours = actor.getFlag(MODULE_ID, "sessions") ?? 0;
  const goal = getTargetSessions(actor);
  const count = normalizeCheckpointCount(actor.getFlag(MODULE_ID, "checkpointCount") ?? getDefaultCheckpointCount());
  const passed = getClearedCheckpoint(actor, hours, goal, count);
  const uuid = actor.getFlag(MODULE_ID, "featUuid") ?? null;
  return {
    feat: uuid ? { uuid, name: actor.getFlag(MODULE_ID, "trainingName") ?? null, category: actor.getFlag(MODULE_ID, "featCategory") ?? null } : null,
    hours,
    goal,
    percent: Math.min(100, Math.round((hours / goal) * 100)),
    checkpoints: getCheckpointSessions(goal, count),
    passedCheckpoint: passed,
    checkpointDue: Boolean(uuid) && isAtCheckpoint(hours, goal, count, passed),
    recoveryUntil: getRecoveryUntil(actor, hours),
    complete: Boolean(uuid) && isTrainingComplete(actor, hours, goal, count),
    granted: Boolean(uuid) && hasLinkedFeat(actor),
    request: actor.getFlag(MODULE_ID, "request") ?? null,
    history: getHistory(actor).map(entry => ({ ...entry, before: { ...entry.before }, after: { ...entry.after } }))
  };
}

function requireTraining(actor) {
  if (!actor.getFlag(MODULE_ID, "featUuid")) throw new Error(`${MODULE_ID} | ${actor.name} has no training`);
  return actor;
}

const API = {
  openDashboard,
  openFeatPicker: ref => openFeatPicker(resolveActor(ref)),
  getTraining,
  // feat: Item belgesi ya da UUID'si. Başladıysa true döner.
  startTraining: async (ref, feat) => linkFeat(resolveActor(ref), typeof feat === "string" ? await fromUuid(feat) : feat),
  addHours: async (ref, hours) => {
    const actor = requireTraining(resolveActor(ref));
    if (!Number.isFinite(hours) || hours < 1) throw new Error(`${MODULE_ID} | hours must be 1 or more`);
    await addHours(actor, Math.floor(hours));
    return getTraining(actor);
  },
  setHours: async (ref, hours, options) => {
    const actor = requireTraining(resolveActor(ref));
    if (!Number.isFinite(hours) || hours < 0) throw new Error(`${MODULE_ID} | hours must be 0 or more`);
    await setHours(actor, hours, options);
    return getTraining(actor);
  },
  undoLastChange: ref => undoLastChange(resolveActor(ref)),
  // Onay sormadan kaldırır; karaktere verilmiş feat'e dokunmaz.
  removeTraining: ref => resetTraining(resolveActor(ref)),
  // Tamamlanmamış eğitimde hata verir; { force: true } ile yine de verilir. { here: true } seçimi bu istemcide açar.
  grantFeat: (ref, { force = false, here = false } = {}) => {
    const actor = requireTraining(resolveActor(ref));
    if (!force && !getTraining(actor).complete) throw new Error(`${MODULE_ID} | ${actor.name} has not completed the training`);
    return grantFeat(actor, { here });
  }
};

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

})();
