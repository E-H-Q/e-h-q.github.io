// ENTITY.JS: UNIFIED ENTITY SYSTEM FOR ALL CHARACTERS

const EntitySystem = {
	_explosionQueue: [],
	_explosionPending: false,

	hasLOS: function(entity, targetX, targetY, ignoreShields = false) {
		const path = line({x: entity.x, y: entity.y}, {x: targetX, y: targetY});
		for (let i = 1; i < path.length - 1; i++) {
			if (wallBlocksLOS(wallAt(path[i].x, path[i].y), ignoreShields)) return false;
		}
		return true;
	},

	calculateMovement: function(entity, specialMode = null) {
		const playerMover = isPlayerControlled(entity);
		if (entity.range === 1) {
			return helper.getAdjacentTiles(entity.x, entity.y, true)
				.filter(tile => !helper.tileBlocked(tile.x, tile.y, playerMover, entity) &&
					!(playerMover && helper.entityAt(tile.x, tile.y, e => e !== entity && isPlayerControlled(e))))
				.map(tile => ({x: tile.x, y: tile.y, path: [tile]}));
		}

		circle(entity.y, entity.x, entity.range);
		convert(entity);
		if (!pts) return [];

		const fly = helper.hasTrait(entity, 'flying');
		entities.forEach(e => {
			if (e !== entity && e.hp > 0 && !helper.isGrenadeEntity(e) && pts[e.x]?.[e.y] !== undefined) {
				if (fly || (playerMover && isPlayerControlled(e))) return;
				pts[e.x][e.y] = 0;
			}
		});

		if (specialMode === 'peek') entity.range = Math.floor(savedPlayerRange / 2);

		// Dijkstra flood fill; state = tile + diagonal parity (diagonals cost 1,2,1,2...)
		const range = entity.range;
		const best = new Map();
		const start = (entity.x * size + entity.y) * 2;
		best.set(start, 0);
		const buckets = [[start]];
		const offs = [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]];

		for (let cost = 0; cost <= range; cost++) {
			for (const key of buckets[cost] || []) {
				if (best.get(key) !== cost) continue;
				const idx = key >> 1, parity = key & 1;
				const cx = (idx / size) | 0, cy = idx % size;
				for (const [dx, dy] of offs) {
					const nx = cx + dx, ny = cy + dy;
					if (!helper.inBounds(nx, ny) || pts[nx][ny] <= 0) continue;
					const diag = dx !== 0 && dy !== 0;
					const nCost = cost + (diag && parity ? 2 : 1) + (pts[nx][ny] === 2 ? 1 : 0);
					if (nCost > range) continue;
					const nKey = (nx * size + ny) * 2 + (diag ? parity ^ 1 : parity);
					if (best.get(nKey) <= nCost) continue;
					best.set(nKey, nCost);
					(buckets[nCost] = buckets[nCost] || []).push(nKey);
				}
			}
		}

		const validMoves = [];
		const seen = new Set();
		for (const key of best.keys()) {
			const idx = key >> 1;
			if (idx === start >> 1 || seen.has(idx)) continue;
			seen.add(idx);
			const mx = (idx / size) | 0, my = idx % size;
			if (helper.entityAt(mx, my, e => e !== entity && !helper.isGrenadeEntity(e) && (fly || (playerMover && isPlayerControlled(e))))) continue;
			validMoves.push({x: mx, y: my});
		}
		return validMoves;
	},

	displayMovement: function(entity, specialMode = null) {
		ctx.fillStyle = "rgba(0, 255, 0, 0.5)";
		const moves = this.calculateMovement(entity, specialMode);
		moves.forEach(move => {
			const coord = new calc.coordinate(move.x, move.y);
			if (isPlayerControlled(entity) && !valid.find(v => v.x === coord.x && v.y === coord.y)) valid.push(coord);
			fillTile(coord.x, coord.y);
		});
		canvas.items(new Set(moves.map(m => m.x + ',' + m.y)));
	},

	moveEntity: function(entity, x, y) {
		if (isAiming) { isAiming = false; update(); }
		if (pts[x]?.[y] === 0) return false;
		entity.x = x;
		entity.y = y;
		return true;
	},

	canAttack: function(entity, target) {
		if (!isPlayerControlled(entity) && line(entity, target).map(t => wallAt(t.x, t.y)).some(w => w?.type === 'shield' && w.damaged && !isPlayerControlled(w.owner))) return false;
		return calc.distance(entity.x, target.x, entity.y, target.y) <= getEntityAttackRange(entity) &&
			(helper.hasTrait(entity, 'canBreach') || helper.hasTrait(entity, 'canDestroy') ?
				clipPathAtWall(line(entity, target), true).some(t => t.x === target.x && t.y === target.y) : this.hasLOS(entity, target.x, target.y));
	},

	attack: function(attacker, targetX, targetY) {
		if (isAiming) { isAiming = false; update(); }

		if (!hasAmmo(attacker)) {
			if (isPlayerControlled(attacker)) console.log("Out of ammo! Press R to reload.");
			return false;
		}

		const weaponDef = getItemDef(attacker.equipment?.weapon);

		// Area weapons use explosion logic directly
		if (weaponDef?.aimStyle === 'area') {
			consumeAmmo(attacker);
			this._explosionQueue.push({
				name: attacker.name,
				x: targetX, y: targetY,
				//traits: ['explode', ...['canDestroy', 'immolate'].filter(t => helper.hasTrait(attacker, t))],
				traits: ['explode', ...['canDestroy', 'immolate', 'stun'].filter(t => helper.hasTrait(attacker, t))],
				_damage: getEntityStat(attacker, 'damage'),
				_radius: weaponDef.areaRadius
			});
			if (!this._explosionPending) this._processBatchExplosions();
			return true;
		}

		const targets = getTargetedEntities(attacker, targetX, targetY).filter(e => e !== attacker && e.hp > 0);
		let attackedAnyone = false;

		for (let burst = 0; burst < (weaponDef?.burst || 1); burst++) {
			if (this.destroyWalls(attacker, targetX, targetY)) attackedAnyone = true;

			for (const enemy of targets) {
				if (enemy.hp <= 0) continue;
				if (calc.random(100) <= calc.hitChance(attacker, enemy)) {
					let dmg = Math.max(0, calc.roll(6) + getEntityStat(attacker, 'damage') - getEntityStat(enemy, 'armor'));
					enemy.hp -= dmg;
					spillBlood(enemy, dmg);
					if (!isPlayerControlled(attacker) && isPlayerControlled(enemy)) canvas.centerOn(enemy.x, enemy.y);
					enemy.lastAttacker = attacker;
					if (enemy.seenX !== undefined) { enemy.seenX = attacker.x; enemy.seenY = attacker.y; }
					console.log(attacker.name + " hits " + enemy.name + " for " + dmg + " DMG!");

					if (helper.hasTrait(attacker, "stun") && !helper.isGrenadeEntity(enemy)) { // cant stun grenades
						if (enemy.has_acted || entities[currentEntityIndex] === enemy) enemy.stunned = true;
						else enemy.has_acted = 'stun';
						console.log(enemy.name + " is Stunned!");
					}

					if (helper.hasTrait(attacker, 'lifesteal') && !helper.isGrenadeEntity(enemy)) {  // No lifesteal HP gain when shooting grenades
						//dmg = Math.min(dmg, enemy.hp);
						if (enemy.hp < 0) dmg += enemy.hp;
						attacker.hp += dmg;
						console.log(attacker.name + " gained " + dmg + " HP from " + enemy.name);
					}
					if (enemy.hp <= 0) this.death(enemy);
				} else {
					console.log(attacker.name + " attacks and misses " + enemy.name + "...");
				}
				attackedAnyone = true;
			}
		}

		if (!attackedAnyone) return false;

		consumeAmmo(attacker);

		if (helper.hasTrait(attacker, 'immolate')) {
			for (const tile of calculateEntityTargeting(attacker, targetX, targetY)) {
				if (calc.roll(2) === 1) helper.igniteTile(tile.x, tile.y);
			}
		}

		return true;
	},

	destroyWalls: function(attacker, targetX, targetY) {
		const canDestroy = helper.hasTrait(attacker, 'canDestroy');
		const canBreach  = helper.hasTrait(attacker, 'canBreach');
		let destroyedAny = false;

		for (const tile of calculateEntityTargeting(attacker, targetX, targetY)) {
			const idx = walls.indexOf(wallAt(tile.x, tile.y));
			if (idx < 0) continue;
			const wall = walls[idx];
			if (wall.permanent) continue;
			if (FLOOR_TILES.has(wall.type)) continue;
			if (wall.type === 'door' && wall.open) continue;
			if (wall.type === 'glass') {
				if (canDestroy || canBreach || wall.damaged) {
					walls.splice(idx, 1);
					console.log(attacker.name + " destroyed glass!");
				} else {
					wall.damaged = true;
				}
				destroyedAny = true;
			} else if (wall.type === 'door' && !wall.open) {
				if (canDestroy) {
					walls.splice(idx, 1);
					console.log(attacker.name + " destroyed a door!");
				} else if (canBreach) {
					if (wall.damaged) {
						walls.splice(idx, 1);
						console.log(attacker.name + " breached through a door!");
					} else {
						wall.damaged = true;
						console.log(attacker.name + " damaged a door!");
					}
				}
				destroyedAny = true;
			} else if (canDestroy) {
				if (wall.open) return destroyedAny;
				walls.splice(idx, 1);
				console.log(attacker.name + " destroyed a wall!");
				destroyedAny = true;
			} else if (canBreach) {
				if (wall.damaged) {
					walls.splice(idx, 1);
					console.log(attacker.name + " breached through a wall!");
				} else {
					wall.damaged = true;
					console.log(attacker.name + " damaged a wall!");
				}
				destroyedAny = true;
			}
		}
		return destroyedAny;
	},

	dropAllItems: function(entity) {
		getInventory(entity).forEach((item, i) => dropInventoryItemAtSlot(entity, i));
	},

	death: function(entity) {
		if (entity.hp > 0) return;
		if (!helper.isGrenadeEntity(entity)) canvas.deathAnim(entity);
		// Players leave a destructible grave tile; entitySpriteId keys off pre-charm allegiance
		if (entitySpriteId(entity) === "player") {
			removeWall(entity.x, entity.y);
			walls.push({x: entity.x, y: entity.y, type: 'grave', graveName: entity.name});
			bloodTiles.delete(entity.x + ',' + entity.y);
		}
		this.dropAllItems(entity);
		if (helper.hasTrait(entity, 'explode')) {
			this._explosionQueue.push(entity);
			if (!this._explosionPending) this._processBatchExplosions();
		}
	},

	_processBatchExplosions: function() {
		if (this._explosionPending || !this._explosionQueue.length) return;
		this._explosionPending = true;

		const delay = parseInt(document.getElementById("turn-delay").value) || 0;
		const firstGrenade = this._explosionQueue[0];
		if (!isZoomedOut) camera = {
			x: firstGrenade.x - Math.round(viewportWidth / 2) + 1,
			y: firstGrenade.y - Math.round(viewportHeight / 2) + 1
		};
		canvas.init();
		update();

		setTimeout(() => {
			const exploded = [];
			while (this._explosionQueue.length) {
				const grenade = this._explosionQueue.shift();
				exploded.push(grenade);
				this._resolveExplosion(grenade);
			}
			canvas.addAnim(delay, () => exploded.forEach(g => canvas.grenadeAreas(g)));
			setTimeout(() => { this._explosionPending = false; update(); }, delay);
		}, delay);
	},

	_resolveExplosion: function(grenade) {
		const itemDef = itemTypes.grenade;
		const { x: ex, y: ey } = grenade;
		const r      = grenade._radius ?? itemDef.damageRadius;
		const damage = grenade._damage ?? itemDef.damage;

		console.log(grenade.name + " explodes at " + ex + ", " + ey + "!");

		const blastTiles = collectAreaTiles(ex, ey, r);
		canvas.explosionAnim(ex, ey, blastTiles);
		for (const tile of blastTiles) {
			removeWall(tile.x, tile.y, w => !FLOOR_TILES.has(w.type) && !w.permanent);
		}

		for (const entity of getEntitiesInTiles(blastTiles)) {
			if (entity === grenade) continue;
			const dmg = Math.max(1, damage - getEntityStat(entity, 'armor'));
			console.log(entity.name + " takes " + dmg + " explosion damage!");
			entity.hp -= dmg;
		
			if (helper.hasTrait(grenade, "stun")) {
				const isCurrent = entities[currentEntityIndex] === entity;
				if (entity.has_acted || isCurrent) entity.stunned = true;
				else entity.has_acted = 'stun';
				console.log(entity.name + " is stunned from the explosion!"); // duplicated console.log here but whatevs
				if (isCurrent) currentEntityTurnsRemaining = 0;
			}
		
			spillBlood(entity, dmg);
			if (entity.hp <= 0) this.death(entity);
		}

		if (helper.hasTrait(grenade, 'immolate')) {
			for (const tile of blastTiles) {
				if (calc.roll(3) === 1) helper.igniteTile(tile.x, tile.y);
			}
		}
	},

	// Returns true if entity can reach any tile further than radius from (centerX, centerY)
	canMoveOutsideRadius: function(entity, centerX, centerY, radius) {
		return this.calculateMovement(entity).some(
			move => calc.distance(move.x, centerX, move.y, centerY) > radius
		);
	},

	triggerExplosion: function(grenade) {
		this._explosionQueue.push(grenade);
		this._processBatchExplosions();
	}
};

window.EntitySystem = EntitySystem;