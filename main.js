// MAIN.JS: HOLDS IMPORTANT VARIABLES AND FUNCTIONS

var c = document.getElementById("canvas");
var ctx = c.getContext("2d");
var action = document.getElementById("actions");
var save_button = document.getElementById("save_button");
var input = document.getElementById("file");
input.value = "";

//const timeout = document.getElementById("turn-delay").value || 250;

var edit = document.getElementById("edit");
edit.checked = false;

var tileSize = 32;
var size = 50;
// Default viewport is wider now that the HTML sidebar is gone (0.7 vs old 0.5)
var viewportWidth = Math.floor((window.innerWidth * 0.7) / tileSize);
var viewportHeight = Math.floor((window.innerWidth * 0.5) / tileSize);

// Fire damage configuration
var fireDamage = 5;

// Charm duration in turns
var charmDuration = 3;

// Enemies only use Charm at or below this HP
var charmHpThreshold = 10

// HP transferred by the Donor ability
var donorAmount = 5;

// Special mode state: null | 'peek' | 'dashAttack' | 'magDump'
var specialMode = null;
var specialModeEntity = null;
// Ability key currently resolving inside executeAbility (covers enemies, which never set specialMode)
var activeAbility = null;
// Peek internals
var peekStep = 0;
var peekStartX = 0;
var peekStartY = 0;
var savedPlayerRange = 0;

// Edit mode tile selection
var selectedEditTiles = []; // array of {x, y} for shift+click selected tiles in edit mode
var editSwap = null;
var editClipboard = null;

// Inventory drag/drop + hover state
window.inventoryDrag = { startSlot: -1, startMouse: null, isDragging: false, item: null, overSlot: -1, mouse: null };
window.inventoryHoverSlot = -1;
window.abilityHoverSlot = -1;
window.abilityDrag = { key: null, startMouse: null, isDragging: false, mouse: null };
window.suppressNextClick = false;

// Colors for extra player-controlled entities
const PLAYER_COLORS = [
	"rgba(0, 180, 100, 0.5)",
	"rgba(180, 0, 180, 0.5)",
	"rgba(200, 100, 0, 0.5)",
	"rgba(0, 180, 200, 0.5)",
	"rgba(200, 180, 0, 0.5)",
];

// Trait definitions
var entityTraits = {
	default:    { name: "Default",    description: "Basic enemy behavior" },
	aggressive: { name: "Aggressive", description: "Chases and hunts target" },
	defensive:  { name: "Defensive",  description: "Seeks cover after taking damage" },
	player:     { name: "Player",     description: "Player-controlled entity" },
	explode: 	{ name: "Explode",	  description: "Explodes on death/countdown"},
	active: 	{ name: "Active", 	  description: "Countdown has been activated"},
	fire:       { name: "On Fire",    description: "(Status) " + fireDamage + "DMG per turn" },
	charmed:   { name: "Charmed",     description: "(Status) Swaps allegiance" },
	flying:   { name: "Flying",       description: "Flies over tiles and entities" },
	immolate:   { name: "Immolate",   description: "Attacks spread fire tiles" },
	lifesteal:  { name: "Life Steal", description: "Heals for damage dealt by attacks" },
	canBreach:  { name: "Breach",     description: "Attacks damage walls. Shoot through 1 tile." },
	canDestroy: { name: "Destroy",    description: "Attacks destroy walls. Shoot through 1 tile." },
	stun: 		{ name: "Stun",    	  description: "Causes hit target to lose their next turn." },
	fireDef:    { name: "Fire Defense", description: "Immune to fire damage" },
	dashAttack: { name: "Dash Attack",description: "(Ability) Dash through enemies" },
	magDump:   { name: "Mag Dump",    description: "(Ability) Fire remaining ammo" },
	charm:     { name: "Charm",       description: "(Ability) Charms enemy on hit for " + charmDuration + " turns" },
	donor:     { name: "Donor",       description: "(Ability) Donate 5HP to adjacent ally" },
	shield:     { name: "Shield",     description: "(Ability) Temporary cover for 1 round" },
	detonate:   { name: "Detonate",   description: "(Ability) Set off a grenade in sight" },
	phase:      { name: "Phase",      description: "(Ability) Phase through 1 wall" },
	peek:       { name: "Peek",       description: "(Ability) Steps around cover, shoots & returns" }
};

function moveEntityList(from, to, e) {
	const i = from.indexOf(e);
	if (i >= 0) from.splice(i, 1);
	if (!to.includes(e)) to.push(e);
}

// Keeps currentEntityIndex anchored when entities die: counts survivors before the
// cursor; if the active entity itself died, sits one back so the next advance lands
// on the following survivor.
function reindexEntityCursor() {
	if (currentEntityIndex < 0 || currentEntityIndex >= entities.length) return;
	let alive = 0;
	for (let i = 0; i < currentEntityIndex; i++) if (entities[i].hp >= 1) alive++;
	if (entities[currentEntityIndex].hp >= 1) currentEntityIndex = alive;
	else {
		currentEntityIndex = alive - 1;
		currentEntityTurnsRemaining = 0;
	}
}

function allEntities() {
	return [...allPlayers, ...allEnemies];
}

function rebuildEntities() {
	entities = [
		...allPlayers,
		...allEnemies.filter(e => !helper.hasTrait(e, 'explode') && e.hp >= 1),
		...allEnemies.filter(e => helper.hasTrait(e, 'explode') && e.hp >= 1)
	];
}

// Charm: target joins the charmer's side until it snaps out (1 in 3 each turn).
// Charmed players adopt the charmer's behavior trait. Originals are snapshot in
// _precharm and restored exactly on uncharm.
// Charmer is optional: without one (e.g. trait toggled in the traits window) the
// target flips to the opposite side and keeps its own behavior trait, or 'default'.
function charmEntity(target, charmer) {
	if (target._precharm) return;
	if (charmer && isPlayerControlled(target) === isPlayerControlled(charmer)) return;
	target._precharm = { traits: target.traits.filter(t => t !== 'charmed'), playerColor: target.playerColor, peer: target.peer };
	entities.forEach(e => { if (e.following === target) e.following = null; });
	target.following = null;
	const joinPlayers = charmer ? isPlayerControlled(charmer) : !isPlayerControlled(target);
	if (joinPlayers) {
		if (!helper.hasTrait(target, 'player')) target.traits.push('player');
		if (!helper.hasTrait(target, 'charmed')) target.traits.push('charmed');
		target.playerColor = "rgba(255, 105, 180, 0.5)";
		target.peer = charmer?.peer;
		moveEntityList(allEnemies, allPlayers, target);
	} else {
		const src = charmer || target;
		const behavior = (src.traits || []).find(t => t === 'default' || t === 'aggressive' || t === 'defensive') || 'default';
		target.traits = target.traits.filter(t => t !== 'player' && t !== 'charmed' && t !== behavior);
		target.traits.push(behavior, 'charmed');
		if (target.seenX === undefined) { target.seenX = 0; target.seenY = 0; }
		if (target.lastAttacker === undefined) target.lastAttacker = null;
		delete target.playerColor;
		moveEntityList(allPlayers, allEnemies, target);
	}
	target.charmRounds = charmDuration;
	const idx = entities.indexOf(target);
	if (idx >= 0 && idx < currentEntityIndex) currentEntityIndex--;
	console.log(target.name + " is Charmed!");
}

// Keeps charm state consistent with the 'charmed' trait, however it was toggled.
function syncCharm(entity) {
	const has = helper.hasTrait(entity, 'charmed');
	if (has && !entity._precharm) charmEntity(entity);
	else if (!has && entity._precharm) uncharmEntity(entity);
}

function uncharmEntity(target) {
	if (!target._precharm) return;
	target.traits = target._precharm.traits.slice();
	if (target._precharm.playerColor !== undefined) target.playerColor = target._precharm.playerColor;
	else delete target.playerColor;
	if (target._precharm.peer !== undefined) target.peer = target._precharm.peer;
	else delete target.peer;
	delete target._precharm;
	delete target.charmRounds;
	if (isPlayerControlled(target)) moveEntityList(allEnemies, allPlayers, target);
	else moveEntityList(allPlayers, allEnemies, target);

	const idx = entities.indexOf(target);
	const leftPlayers = !isPlayerControlled(target);
	if (leftPlayers && idx >= 0 && idx <= currentEntityIndex) currentEntityIndex--;
	rebuildEntities();

	entities.forEach(e => {
		if (e.following === target) {
			console.log(e.name + " stopped following " + target.name + ".");
            e.following = null;
		}
	});
	target.following = null;
	console.log(target.name + " is no longer Charmed!");
}

// Ability definitions. canUse returns null if usable, otherwise the unmet requirement.
var abilityTypes = {
	dashAttack: {
		name: "Dash Attack",
		type: "offensive",
		ap: 1,
		aimStyle: "standard",
		description: "Slash through enemies.",
		canUse: function(entity) {
			if (currentEntityTurnsRemaining < this.ap) return "Requires " + this.ap + " action points";
			const w = getItemDef(entity.equipment?.weapon);
			if (!w || w.aimStyle !== "melee") return "Must equip melee weapon";
			return null;
		},
		validate: function(entity, x, y) { return !!computeDashPath(entity, x, y); },
		execute: function(entity, x, y) {
			isAiming = false;
			const path = computeDashPath(entity, x, y);
			let prevX = entity.x, prevY = entity.y;
			for (const step of path) {
				const target = entities.find(e => e.hp > 0 && !helper.isGrenadeEntity(e) &&
					isPlayerControlled(e) !== isPlayerControlled(entity) && e.x === step.x && e.y === step.y);
				if (target) {
					entity.x = prevX;
					entity.y = prevY;
					EntitySystem.attack(entity, step.x, step.y);
				}
				prevX = step.x;
				prevY = step.y;
			}
			entity.x = x;
			entity.y = y;
			applyTileEffects(entity, path);
		}
	},
	magDump: {
		name: "Mag Dump",
		type: "offensive",
		ap: 1,
		description: "Shoot all remaining ammo in weapon.",
		canUse: function(entity) {
			if (currentEntityTurnsRemaining < this.ap) return "Requires " + this.ap + " action points";
			const weapon = entity.equipment?.weapon;

			const w = getItemDef(weapon);
			if (!w || !w.burst) return "Must equip a burst fire weapon";
			const ammo = weapon.currentAmmo !== undefined ? weapon.currentAmmo : w.maxAmmo;
			if (w.maxAmmo == Infinity || w.aimStyle == "melee") return "Incompatible weapon"
			//if (ammo < w.maxAmmo) return "Requires full ammo";
			return null;
		},
		execute: function(entity, x, y) {
			const weapon = entity.equipment.weapon;
			const maxShots = getItemDef(weapon).maxAmmo;
			for (let i = 0; i < maxShots && weapon.currentAmmo > 0; i++) {
				if (!EntitySystem.attack(entity, x, y)) break;
			}
		}
	},
	donor: {
		name: "Donor",
		type: "defensive",
		ap: 1,
		aimStyle: "standard",
		description: "Give " + donorAmount + "HP to an adjacent ally.",
		canUse: function(entity) {
			if (entity.hp <= donorAmount) return "Requires more than " + donorAmount + " HP";
			if (!entities.some(e => canDonateTo(entity, e) && calc.distance(entity.x, e.x, entity.y, e.y) === 1))
				return "No valid targets.";
			return null;
		},
		validate: function(entity, x, y) {
			return entity.hp > donorAmount && helper.entityAt(x, y, e => canDonateTo(entity, e));
		},
		execute: function(entity, x, y) {
			const target = helper.entityAt(x, y, e => canDonateTo(entity, e));
			entity.hp -= donorAmount;
			target.hp += donorAmount;
			console.log(entity.name + " gave " + donorAmount + " HP to " + target.name + "!");
		}
	},
	shield: {
		name: "Shield",
		type: "defensive",
		ap: 1,
		aimStyle: "standard",
		description: "Temporary shield, destroyed be explosions.",
		canUse: function(entity) {
			if (currentEntityTurnsRemaining < this.ap) return "Requires " + this.ap + " action points";
			return null;
		},
		validate: function(entity, x, y) {
			const w = wallAt(x, y);
			return (!w || FLOOR_TILES.has(w.type)) && !helper.entityAt(x, y, e => !helper.isGrenadeEntity(e));
		},
		execute: function(entity, x, y) {
			removeWall(x, y, w => w.type === 'fire');

			walls.push({x: x, y: y, type: 'shield', owner: entity});
			console.log(entity.name + " put up their Shield!");
		}
	},
	detonate: {
		name: "Detonate",
		type: "offensive",
		ap: 1,
		aimStyle: "direct",
		description: "Detonate a grenade in sight.",
		targets: function(entity) {
			return allEnemies.filter(e => helper.isGrenadeEntity(e) && e.hp > 0 &&
				EntitySystem.hasLOS(entity, e.x, e.y));
		},
		canUse: function(entity) {
			if (!this.targets(entity).length) return "No grenades in sight";
			return null;
		},
		validate: function(entity, x, y) {
			return this.targets(entity).some(g => g.x === x && g.y === y);
		},
		execute: function(entity, x, y) {
			const grenade = this.targets(entity).find(g => g.x === x && g.y === y);
			console.log(entity.name + " detonates a grenade!");
			grenade.turnsRemaining = 0;
			grenade.hp = 0;
			EntitySystem.death(grenade);
		}
	},
	charm: {
		name: "Charm",
		type: "default",
		ap: 1,
		description: "Charm an enemy on hit. Lasts " + charmDuration + " turns.",
		canUse: function(entity) {
			const w = getItemDef(entity.equipment?.weapon);
			if (!w || w.aimStyle !== "direct") return "Requires a Direct aim weapon";
			return null;
		},
		execute: function(entity, x, y) {
			const target = getTargetedEntities(entity, x, y)
				.find(e => e !== entity && !helper.isGrenadeEntity(e) &&
					isPlayerControlled(e) !== isPlayerControlled(entity));
			const hpBefore = target ? target.hp : 0;
			if (EntitySystem.attack(entity, x, y) && target && target.hp < hpBefore && target.hp > 0) {
				charmEntity(target, entity);
			}
		}
	},
	phase: {
		name: "Phase",
		type: "default",
		ap: 2,
		aimStyle: "standard",
		description: "Phase through 1 adjacent wall.",
		targets: function(entity) {
			return helper.getAdjacentTiles(entity.x, entity.y).map(t => ({x: t.x * 2 - entity.x, y: t.y * 2 - entity.y}))
				.filter(t => this.validate(entity, t.x, t.y));
		},
		canUse: function(entity) {
			if (currentEntityTurnsRemaining < this.ap) return "Requires " + this.ap + " action points";
			if (!this.targets(entity).length) return "No wall to phase through";
			return null;
		},
		validate: function(entity, x, y) {
			const dx = x - entity.x, dy = y - entity.y;
			if ((dx % 2) || (dy % 2) || Math.abs(dx) > 2 || Math.abs(dy) > 2 || (!dx && !dy)) return false;
			const w = wallAt(entity.x + dx / 2, entity.y + dy / 2);
			return (w?.type === 'glass' || wallBlocksLOS(w)) && helper.inBounds(x, y) && !helper.tileBlocked(x, y, false, entity);
		},
		execute: function(entity, x, y) {
			entity.x = x;
			entity.y = y;
			console.log(entity.name + " phased through a wall!");
		}
	},
	peek: {
		name: "Peek", type: "default", ap: 2, description: "Step around cover, shoot & return.",
		canUse: entity => helper.hasTrait(entity, 'peek') ? abilityTypes.shield.canUse.call(abilityTypes.peek, entity) : "Requires Peek"
	}
};

for (const k in abilityTypes) abilityTypes[k].description += " Costs " + abilityTypes[k].ap + "AP";

// Deducts an ability's AP cost from the acting entity's remaining actions.
function spendAP(key) {
	currentEntityTurnsRemaining -= abilityTypes[key].ap;
}

// Single entry point for using an ability at a target tile. Returns false (at no cost) when invalid.
function executeAbility(key, entity, x, y) {
	const a = abilityTypes[key];
	if (a.validate && !a.validate(entity, x, y)) return false;
	specialMode = null;
	specialModeEntity = null;
	activeAbility = key;
	try { a.execute(entity, x, y); } finally { activeAbility = null; }
	helper.tileEffects(entity);
	spendAP(key);
	if (isPlayerControlled(entity)) { action.value = window.lastUsedAction || "move"; action.disabled = false; }
	update();
	return true;
}

// Console override for logging
function printLog(message) {
	var logger = document.getElementById('log');
	logger.insertAdjacentHTML('beforeend', (typeof message === 'object' ? JSON.stringify(message) : message) + '<br />');
	while (logger.childNodes.length > 800) logger.removeChild(logger.firstChild);
}

console.log = function(message) {
	if (typeof net !== 'undefined' && net.peer) {
		if (net.applying) return;
		net.logs.push(message);
	}
	printLog(message);
};

function createAndFillTwoDArray({rows, columns, defaultValue}) {
	return Array.from({length: rows}, () => Array(columns).fill(defaultValue));
}

function resizePtsArray() {
	pts = createAndFillTwoDArray({rows: size, columns: size, defaultValue: 1});
}

var pts = createAndFillTwoDArray({rows: size, columns: size, defaultValue: 1});
var valid = [];
var walls = [];

var _wallMap = new Map();
var _wallSrc = null;
function _indexWalls() {
	_wallMap.clear();
	for (const w of walls) {
		const k = w.x + ',' + w.y;
		if (!_wallMap.has(k) || w.type === 'shield') _wallMap.set(k, w);
	}
	if (_wallSrc !== walls) {
		_wallSrc = walls;
		['push', 'splice'].forEach(m => {
			const orig = walls[m].bind(walls);
			walls[m] = (...a) => { _wallMap._stale = true; return orig(...a); };
		});
	}
	_wallMap._stale = false;
}
function wallAt(x, y) {
	if (_wallSrc !== walls || _wallMap._stale) _indexWalls();
	return _wallMap.get(x + ',' + y);
}
function removeWall(x, y, pred) {
	const i = walls.findIndex(w => w.x === x && w.y === y && (!pred || pred(w)));
	if (i >= 0) walls.splice(i, 1);
	return i >= 0;
}
const FLOOR_TILES = new Set(['water', 'fire', 'pit']);
var turns_taken = 0;
var enemyChainDepth = 0; // >0 while synchronously resolving enemy actions; rendering deferred to chain end
var camera = {x: 0, y: 0};
var mouse_pos = {x: 0, y: 0};
var array;
var graph;
			
// 20-slot sparse inventory (length stays fixed, nulls = empty slots)
var player = {
	name: "player",
	hp: 20,
	maxHp: 20,
	x: Math.floor(viewportWidth / 2),
	y: Math.floor(viewportHeight / 2),
	range: 3,
	attack_range: 4,
	throw_range: 6,
	hit_near: 80,
	hit_far: 40,
	turns: 2,
	inventory: new Array(20).fill(null),
	equipment: {},
	traits: ['player'],
	playerColor: "rgba(0, 0, 255, 0.5)",
	has_acted: false
};

var enemy = {
	name: "enemy",
	hp: 15,
	x: 2,
	y: 2,
	range: 3,
	attack_range: 3,
	throw_range: 6,
	hit_near: 80,
	hit_far: 40,
	turns: 2,
	seenX: 0,
	seenY: 0,
	inventory: new Array(20).fill(null),
	traits: []
};

// attack_range is base; equipped item bonuses are applied on spawn
var enemyPresets = {
	kkimp: {
		name: "kamikaze imp", hp: 10, range: 4, attack_range: 1, throw_range: 6, hit_near: 80, hit_far: 60, turns: 2,
		trait: "aggressive", traits: ['explode'],
		items: [{itemType: 'grenade', quantity: 5}]
	},
	stunner: {
		name: "stunner", hp: 25, range: 4, attack_range: 6, throw_range: 6, hit_near: 80, hit_far: 60, turns: 2,
		trait: "defensive", traits: ['stun', 'shield', 'phase'],
		items: [{itemType: 'healthPotion', quantity: 1}]
	},
	wraith: {
		name: "wraith", hp: 35, range: 5, attack_range: 3, throw_range: 6, hit_near: 80, hit_far: 40, turns: 2,
		trait: "aggressive", traits: ['dashAttack', 'lifesteal'],
		items: [{itemType: 'knife', effects: [{stat: "damage", value: 13}], displayName: "Scythe"}]
	},
	gaurd: {
		name: "Gaurd", hp: 50, range: 3, attack_range: 3, throw_range: 6, hit_near: 80, hit_far: 60, turns: 2,
		trait: "defensive", traits: ['shield', 'canBreach'],
		items: [{itemType: 'shotgun', effects: [{stat: "damage", value: 10}]}]
	},
	gunner: {
		name: "gunner", hp: 45, range: 3, attack_range: 1, throw_range: 6, hit_near: 70, hit_far: 60, turns: 2,
		trait: "aggressive", traits: ['magDump'],
		items: [{itemType: 'machinegun', effects: [{stat: "damage", value: 5}, {stat: "attack_range", value: 1}]}, {itemType: 'grenade', quantity: 2}]
	},
	firebreather: {
		name: "firebreather", hp: 45, range: 2, attack_range: 4, throw_range: 6, hit_near: 90, hit_far: 20, turns: 2,
		trait: "aggressive", traits: ['fireDef'],
		items: [{itemType: 'shotgun', traits: ['fireDef', 'immolate'], displayName: "Flame Thrower"}, {itemType: 'scope'}]
	}
};

function onPresetChange() {
	const p = enemyPresets[document.getElementById('spawn_preset').value] || enemy;
	['name', 'hp', 'range', 'attack_range', 'throw_range', 'hit_near', 'hit_far', 'turns'].forEach(k => document.getElementById('spawn_' + k).value = p[k]);
	document.getElementById('spawn_trait').value = p.trait || "default";
}

var allEnemies = [];
var allPlayers = [player]; // All player-controlled entities; player is always allPlayers[0]
var entities = [];

// Returns true if entity has the 'player' trait
function isPlayerControlled(entity) {
	return entity && entity.traits && entity.traits.includes('player');
}

// Returns the active player-controlled entity this turn, or original player as fallback
function getActivePlayerEntity() {
	const current = entities[currentEntityIndex];
	return (current && (edit.checked || isPlayerControlled(current))) ? current : player;
}

function updatePlayer() {
	const target = (typeof getSelectedPlayer === 'function') ? getSelectedPlayer() : player;

	// Strip equipment effects so we're working with raw base stats
	if (target.equipment) {
		for (let slot in target.equipment) {
			if (target.equipment[slot]) {
				const itemDef = getItemDef(target.equipment[slot]);
				if (itemDef) applyEquipmentEffects(target, itemDef, false);
			}
		}
	}

	// Apply new base stats from fields
	target.name = document.getElementById('player_name').value || target.name;
	target.hp = parseInt(document.getElementById('player_hp').value) || target.hp;
	target.maxHp = parseInt(document.getElementById('player_maxHp').value) || target.maxHp;
	target.range = parseInt(document.getElementById('player_range').value) || target.range;
	target.attack_range = parseInt(document.getElementById('player_attack_range').value) || target.attack_range;
	target.throw_range = parseInt(document.getElementById('player_throw_range').value) || target.throw_range;
	target.hit_near = parseInt(document.getElementById('player_hit_near').value) || target.hit_near;
	target.hit_far = parseInt(document.getElementById('player_hit_far').value) || target.hit_far;
	target.turns = parseInt(document.getElementById('player_turns').value) || target.turns;

	// Re-apply equipment effects on top of new base stats
	if (target.equipment) {
		for (let slot in target.equipment) {
			if (target.equipment[slot]) {
				const itemDef = getItemDef(target.equipment[slot]);
				if (itemDef) applyEquipmentEffects(target, itemDef, true);
			}
		}
	}

	const playerX = document.getElementById('player_x').value;
	const playerY = document.getElementById('player_y').value;

	if (playerX !== "" && playerY !== "") {
		const x = parseInt(playerX);
		const y = parseInt(playerY);
		if (helper.inBounds(x, y)) {
			target.x = x;
			target.y = y;
		}
		document.getElementById('player_x').value = "";
		document.getElementById('player_y').value = "";
	}

	if (typeof updatePlayerSelect === 'function') updatePlayerSelect();
	update();
}

function spawnEnemy() {
	const name = document.getElementById('spawn_name').value || "enemy";
	const hp = parseInt(document.getElementById('spawn_hp').value) || 15;
	const manualX = document.getElementById('spawn_x').value;
	const manualY = document.getElementById('spawn_y').value;
	const range = parseInt(document.getElementById('spawn_range').value);
	const attackRange = parseInt(document.getElementById('spawn_attack_range').value) || 3;
	const throwRange = parseInt(document.getElementById('spawn_throw_range').value) || 6;
	const hitNear = parseInt(document.getElementById('spawn_hit_near').value) || 80;
	const hitFar = parseInt(document.getElementById('spawn_hit_far').value) || 40;
	const turnsVal = parseInt(document.getElementById('spawn_turns').value) || 2;
	const trait = document.getElementById('spawn_trait').value || "default";
	const type = document.getElementById('spawn_preset').value;
	const preset = enemyPresets[type];

	let spawnX = null, spawnY = null;

	if (manualX !== "" && manualY !== "") {
		const x = parseInt(manualX);
		const y = parseInt(manualY);
		if (helper.inBounds(x, y) && !helper.tileBlocked(x, y)) {
			spawnX = x;
			spawnY = y;
		}
		document.getElementById('spawn_x').value = "";
		document.getElementById('spawn_y').value = "";
	} else {
		const adjacentOffsets = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
		outerLoop:
		for (let offset of adjacentOffsets) {
			for (let e of allEnemies) {
				const testX = e.x + offset[0];
				const testY = e.y + offset[1];
				if (helper.inBounds(testX, testY) && !helper.tileBlocked(testX, testY)) {
					spawnX = testX;
					spawnY = testY;
					break outerLoop;
				}
			}
		}
	}

	if (spawnX !== null) {
		const newEnemy = {
			name, hp, range,
			x: spawnX, y: spawnY,
			attack_range: attackRange,
			throw_range: throwRange,
			hit_near: hitNear,
			hit_far: hitFar,
			turns: turnsVal,
			seenX: 0, seenY: 0,
			inventory: new Array(maxInventorySlots).fill(null),
			traits: [trait, ...(preset ? preset.traits : [])],
			maxHp: hp,
			lastAttacker: null,
			following: null,
			has_acted: false
		};
		if (preset) {
			newEnemy.type = type;
			preset.items.forEach(i => {
				const slot = findFirstEmptySlot(newEnemy);
				newEnemy.inventory[slot] = Object.assign(structuredClone(i), {id: nextItemId++});
				if (itemTypes[i.itemType].type === "equipment") equipItem(newEnemy, slot);
			});
		}
		allEnemies.push(newEnemy);
		if (!edit.checked && EntitySystem.hasLOS(newEnemy, player.x, player.y)) {
			newEnemy.seenX = player.x;
			newEnemy.seenY = player.y;
		}
		update();
	} else {
		console.log("No valid spawn location found!");
	}
}

var populate = {
	reset: () => {
		if (pts.length !== size || pts[0]?.length !== size) resizePtsArray();
		else pts.forEach(r => r.fill(1));
	},
	walls: (entity) => {
		const fly = helper.hasTrait(entity, 'flying');
		walls.forEach(w => {
			if (pts[w.x]?.[w.y] !== undefined) {
				if (fly && (w.type === 'water' || w.type === 'pit')) {
					pts[w.x][w.y] = 1;
				} else if (w.type === 'water') {
					pts[w.x][w.y] = 2;
				} else if (w.type === 'fire') {
					pts[w.x][w.y] = 3;
				} else if (w.type === 'door' && w.open) {
					pts[w.x][w.y] = 1;
				} else {
					pts[w.x][w.y] = 0;
				}
			}
		});
	},
	enemies: () => {
		entities.forEach(e => {
			if (e !== player && e.hp > 0 && !helper.isGrenadeEntity(e) && pts[e.x]?.[e.y] !== undefined) {
				pts[e.x][e.y] = 0;
			}
		});
	},
	player: () => {
		if (player.hp > 0 && pts[player.x]?.[player.y] !== undefined) {
			pts[player.x][player.y] = 0;
		}
	}
};

var helper = {
	moveCursorTo: (wx, wy, center = false) => { // moves cursor to x/y, can center camera on cursor!
		window.cursorWorldPos = {
			x: Math.max(0, Math.min(size - 1, wx)),
			y: Math.max(0, Math.min(size - 1, wy))
		};
		cursorVisible = true;
		keyboardMode = true;

		if (isAiming) {
			if (center) {
				const halfW = Math.round(viewportWidth / 2);
				const halfH = Math.round(viewportHeight / 2);

				camera = aimCamera = {
					x: Math.round(wx - halfW + 1),
					y: Math.round(wy - halfH + 1)
				};
			} else {
				updateCamera();
			}
			canvas.init();
		}
		update();
	},

	isGrenadeEntity: (e) => !!e && helper.hasTrait(e, 'explode') && e.turnsRemaining !== undefined,

	grenadesAt: (x, y) => allEnemies.filter(e => helper.isGrenadeEntity(e) && e.hp > 0 && e.x === x && e.y === y),

	hasGrabbableAt: (x, y) => helper.itemsAt(x, y).length > 0 || helper.grenadesAt(x, y).length > 0,

	wallBlocks: (w, entity) => !!w && w.type !== 'water' && w.type !== 'fire' && !(w.type === 'door' && w.open) &&
		!(w.type === 'pit' && helper.hasTrait(entity, 'flying')),

	tileBlocked: (x, y, passThroughPlayers = false, entity) => {
		return helper.wallBlocks(wallAt(x, y), entity) ||
		       allEnemies.some(e => e.hp > 0 && !helper.isGrenadeEntity(e) && e.x === x && e.y === y) ||
		       (!passThroughPlayers && (allPlayers.some(e => e.hp > 0 && e.x === x && e.y === y) || (player.x === x && player.y === y)));
	},

	getAdjacentTiles: (x, y, includeDiagonal = true) => {
		const offsets = includeDiagonal ?
			[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]] :
			[[0,-1],[-1,0],[1,0],[0,1]];
		return offsets
			.map(([dx, dy]) => ({x: x + dx, y: y + dy}))
			.filter(tile => helper.inBounds(tile.x, tile.y));
	},

	hasTrait: (entity, trait) => {
		if (!entity) return;
		return (entity.traits && entity.traits.includes(trait)) ||
			(!!entity.equipment && Object.values(entity.equipment).some(i => getItemDef(i)?.traits?.includes(trait)));
	},

	findNearestCover: (entity, fromX, fromY) => {
		const searchRadius = entity.range * entity.turns;
		const coverTiles = [];
		for (let x = Math.max(0, entity.x - searchRadius); x <= Math.min(size - 1, entity.x + searchRadius); x++) {
			for (let y = Math.max(0, entity.y - searchRadius); y <= Math.min(size - 1, entity.y + searchRadius); y++) {
				if (helper.tileBlocked(x, y, false, entity)) continue;
				if (x === entity.x && y === entity.y) continue;
				if (!EntitySystem.hasLOS({x, y}, fromX, fromY)) {
					coverTiles.push({ x, y, distance: calc.distance(entity.x, x, entity.y, y) });
				}
			}
		}
		if (coverTiles.length === 0) return null;
		coverTiles.sort((a, b) => a.distance - b.distance);
		return coverTiles[0];
	},

	applyStatusEffects: function(entity) {
		if (!entity) return;

		if (helper.hasTrait(entity, "fire")) {
			// 1 in 3 chance to remove fire trait
			if (calc.roll(3) == 1) {
				entity.traits = entity.traits.filter(trait => trait != "fire");
				console.log(entity.name + " stopped burning.");
			} else {
				entity.hp -= fireDamage;
				console.log(entity.name + " takes " + fireDamage + " fire damage!");
			}
		}

		if (helper.hasTrait(entity, "charmed")) {
			entity.charmRounds = (entity.charmRounds || charmDuration) - 1;
			if (entity.charmRounds <= 0) uncharmEntity(entity);
		}

		if (entity.hp <= 0) {
			EntitySystem.death(entity);
		}
	},

	entityAt: (x, y, pred) => entities.find(e => e.hp > 0 && e.x === x && e.y === y && (!pred || pred(e))),
	itemsAt: (x, y) => mapItems.filter(i => i.x === x && i.y === y),
	inBounds: (x, y) => x >= 0 && y >= 0 && x < size && y < size,

	// Fire/water trait changes for an entity on a tile. Defaults to the tile it stands on.
	tileEffects: function(entity, x, y) {
		if (!entity) return null;
		if (helper.hasTrait(entity, 'fireDef')) {
			if (helper.hasTrait(entity, 'fire')) entity.traits = entity.traits.filter(t => t !== 'fire');
			return null;
		}
		const w = wallAt(x ?? entity.x, y ?? entity.y);
		if (w?.type === 'fire' && !helper.hasTrait(entity, 'fire')) {
			if (!entity.traits) entity.traits = [];
			entity.traits.push('fire');
			console.log(entity.name + " caught fire!");
			return 'fire';
		}
		if (w?.type === 'water' && helper.hasTrait(entity, 'fire')) {
			entity.traits = entity.traits.filter(t => t !== 'fire');
			console.log(entity.name + " got wet!");
			return 'water';
		}
		return null;
	},

	// Set a tile alight and ignite whoever is standing on it. No-op on non-fire terrain.
	igniteTile: function(x, y) {
		const w = wallAt(x, y);
		if (w && w.type !== 'fire') return;
		if (!w) walls.push({x: x, y: y, type: 'fire'});
		helper.tileEffects(helper.entityAt(x, y), x, y);
	},

	removeRandomFireTiles: function() {
		for (let i = walls.length - 1; i >= 0; i--) {
			if (walls[i].type === 'fire' && !walls[i].permanent) {
				// 1 in 5 chance to remove fire tile
				if (calc.roll(5) === 1) {
					walls.splice(i, 1);
				}
			}
		}
	}
};

var calc = {
	random: (n) => Math.floor(Math.random() * n) + 1,

	coordinate: function(x, y) {
		this.x = x;
		this.y = y;
	},

	distance: (x1, x2, y1, y2) => Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)),

	hitChance: (attacker, target) => {
		const range = getEntityAttackRange(attacker);
		const d = Math.min(calc.distance(attacker.x, target.x, attacker.y, target.y), range);
		const near = getEntityStat(attacker, 'hit_near');
		const far = getEntityStat(attacker, 'hit_far');
		const step = (near - far) / (range - 1);
		return range <= 1 ? near : Math.round(near - (d - 1) * step);
	},

	move: function(entity) {
		// Peek movement display only applies to the entity that activated it
		const mode = (specialMode === 'peek' && peekStep === 1 && entity === specialModeEntity) ? 'peek' : null;
		EntitySystem.displayMovement(entity, mode);
	},

	roll: function(sides, dice = 1) {
		if (dice === 1) return this.random(sides);
		return Array.from({length: dice}, () => this.random(sides));
	}
};