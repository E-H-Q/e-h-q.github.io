// TURNS.JS: HANDLES TURN ORDER AND TURN ACTIONS (OPTIMIZED)

var currentEntityIndex = -1;
var currentEntityTurnsRemaining = 0;
var hasDied = false;

function groupLeadsWithFollowers() {
    // Remember the currently-active entity so we can keep currentEntityIndex pointing at them after the reorder
    const activeEntity = (typeof entities !== 'undefined' && currentEntityIndex >= 0) ? entities[currentEntityIndex] : null;
    // Collapse any follow chains first so each follower points at their actual root
    allPlayers.forEach(e => {
        while (e.following && e.following.following) e.following = e.following.following;
    });
    const isLead = p => isPlayerControlled(p) && allPlayers.some(o => o.following === p);
    const leadsWithFollowers = [];
    allPlayers.forEach(p => {
        if (isLead(p)) {
            leadsWithFollowers.push(p);
            allPlayers.forEach(f => { if (f.following === p) leadsWithFollowers.push(f); });
        }
    });
    const remaining = allPlayers.filter(p => !leadsWithFollowers.includes(p));
    allPlayers.length = 0;
    allPlayers.push(...leadsWithFollowers, ...remaining);
    // Re-anchor currentEntityIndex on the active entity if it's a player (they live at the start of entities)
    if (activeEntity && isPlayerControlled(activeEntity)) {
        const newIdx = allPlayers.indexOf(activeEntity);
        if (newIdx >= 0) currentEntityIndex = newIdx;
    }
}

function startFollowing(follower, followed) {
    if (allEnemies.some(e => !helper.isGrenadeEntity(e) && turns.engaged(e))) {
        console.log("Cannot follow while in combat!");
        return;
    }
    let cursor = followed;
    while (cursor) {
        if (cursor === follower) return;
        cursor = cursor.following;
    }
    // Always follow the root of the chain directly
    let root = followed;
    while (root.following) root = root.following;
    follower.following = root;
    groupLeadsWithFollowers();
    if (currentEntityTurnsRemaining >= follower.turns) currentEntityIndex = -1;
    currentEntityTurnsRemaining = 0;
    console.log(follower.name + " is following " + root.name + ".");
}

var turns = {
    // === NEW: PERFORMANCE CACHE ===
    updateAwarenessCache: function() {
        const playerEntities = entities.filter(e => isPlayerControlled(e) && e.hp > 0);
        this._visibleCache = new Map();
        allEnemies.forEach(enemy => {
            enemy.awareOfPlayer = false;
            if (enemy.hp < 1) return;
            const vis = playerEntities.filter(p => EntitySystem.hasLOS(enemy, p.x, p.y, true));
            if (vis.length) enemy.awareOfPlayer = true;
            this._visibleCache.set(enemy, vis);
        });
    },

    shouldProcessEntity: function(entity) {
        if (!entity || entity.hp < 1) return false;
        if (helper.isGrenadeEntity(entity)) return helper.hasTrait(entity, 'active');
        if (isPlayerControlled(entity) || entity.awareOfPlayer) return true;
        const z = isZoomedOut ? 2 : 1, vw = viewportWidth / z, vh = viewportHeight / z, buffer = 5;
        return allPlayers.some(p => {
            const cx = p.x - Math.round(vw / 2) + 1, cy = p.y - Math.round(vh / 2) + 1;
            return entity.x >= cx - buffer && entity.x <= cx + vw + buffer &&
                entity.y >= cy - buffer && entity.y <= cy + vh + buffer;
        });
    },

    engaged: function(e) {
        return !isPlayerControlled(e) && (e.seenX !== 0 || e.seenY !== 0) && this.shouldProcessEntity(e);
    },

    _roundReset: function() {
        for (let i = walls.length - 1; i >= 0; i--) {
            if (walls[i].type === 'shield' && (!walls[i].owner || walls[i].owner.hp < 1)) walls.splice(i, 1);
        }
    },

    _chainStep: function(fn) {
        enemyChainDepth++;
        try { fn(); update(); } finally { enemyChainDepth--; }
        if (!enemyChainDepth) update();
    },

    check: function() {
        if (EntitySystem._explosionPending || edit.checked) return; // explosion animation in progress
        if (allPlayers.length === 0 && !allEnemies.some(e => e.hp > 0 && e._precharm?.traits.includes('player'))) {
            if (!hasDied) {
                const music = new Audio('src/audio/sound.wav');
                music.play();
                music.loop = false;
                music.playbackRate = 1.5;
                console.log("YOU DIED\n");
                hasDied = true;
            }
            return;
        }
        hasDied = false;
        const cur = entities[currentEntityIndex];
														
        if (net.guest && (currentEntityTurnsRemaining <= 0 || !isPlayerControlled(cur) || cur.following)) return net.drawPreview();
        if (currentEntityIndex >= entities.length) { currentEntityIndex = -1; currentEntityTurnsRemaining = 0; this._roundReset(); }

        if (currentEntityTurnsRemaining <= 0) {
            const previousEntity = entities[currentEntityIndex];
            const hasEnemies = allEnemies.some(e => this.engaged(e));
            const isLastPlayer = previousEntity && isPlayerControlled(previousEntity) && !previousEntity.following && currentEntityIndex === allPlayers.length - 1;
            const needsDelay = isLastPlayer && hasEnemies && !this._playerTurnEndReady;

            if (needsDelay) {
                if (!this._playerTurnEndPending) {
                    this._playerTurnEndPending = true;
                    setTimeout(() => {
                        this._playerTurnEndPending = false;
                        this._playerTurnEndReady = true;
                        update();
                    }, parseInt(document.getElementById('turn-delay').value) || 0);
                }
            } else {
                this._playerTurnEndReady = false;

                if (specialMode === 'peek') this.endPeek();

                // Apply fire/water effects from the tile the entity is currently standing on
                helper.tileEffects(previousEntity);

                // Apply fire damage at end of turn
                if (previousEntity) {
                    helper.applyStatusEffects(previousEntity);
                }

                const playerCamera = {
                    x: player.x - Math.round(viewportWidth / 2) + 1,
                    y: player.y - Math.round(viewportHeight / 2) + 1
                };

                // Only remove fire tiles after player-controlled entity turns
                if (previousEntity && isPlayerControlled(previousEntity)) {
                    const buffer = 5;
                    const prevInActiveRange = (
                        previousEntity.x >= playerCamera.x - buffer &&
                        previousEntity.x <= playerCamera.x + viewportWidth + buffer &&
                        previousEntity.y >= playerCamera.y - buffer &&
                        previousEntity.y <= playerCamera.y + viewportHeight + buffer
                    );
                    if (prevInActiveRange) {
                        helper.removeRandomFireTiles();
                    }
                }

                // Advance to next entity
                if (previousEntity) previousEntity.has_acted = true;
                const nextIdx = () => entities.findIndex(e => !e.has_acted && this.shouldProcessEntity(e));
                currentEntityIndex = nextIdx();
                const wrapped = currentEntityIndex < 0;
                for (let pass = 0; pass < 2 && currentEntityIndex < 0; pass++) { // 2nd pass: everyone stunned, skip the round
					[...entities].forEach(e => {
						if (e.has_acted === 'stun') { helper.tileEffects(e); helper.applyStatusEffects(e); }
						if (!pass) processInventoryGrenades(e);
					});
					entities.forEach(e => { e.has_acted = e.stunned ? 'stun' : false; delete e.stunned; });
                    this._roundReset();
                    currentEntityIndex = nextIdx();
                }

                if (!entities[currentEntityIndex]) currentEntityIndex = 0;
                currentEntityTurnsRemaining = entities[currentEntityIndex].turns;
                action.value = "move";
                const side = isPlayerControlled(entities[currentEntityIndex]);
                if (wrapped || isPlayerControlled(previousEntity) !== side) {
                    for (let i = walls.length - 1; i >= 0; i--) {
                        if (walls[i].type === 'shield' && isPlayerControlled(walls[i].owner) === side) walls.splice(i, 1);
                    }
                    if (!side) {
                        resetInventoryDrag();
                        resetAbilityDrag();
                        closeUIGridSelect();
                    }
                }
                if (entities[currentEntityIndex]) entities[currentEntityIndex]._droppedGrenadeThisRound = false;

                const currentEntity = entities[currentEntityIndex];
                helper.tileEffects(currentEntity);
                if (!EntitySystem._explosionPending && isPlayerControlled(currentEntity)) camera = {
                    x: currentEntity.x - Math.round(viewportWidth / 2) + 1,
                    y: currentEntity.y - Math.round(viewportHeight / 2) + 1
                };

                if (isPlayerControlled(currentEntity) && keyboardMode && cursorVisible) {
                    window.cursorWorldPos = {x: currentEntity.x, y: currentEntity.y};
                }

                this._advancedTurn = true;
                return;
            }
        }

        let currentEntity = entities[currentEntityIndex];
        if (currentEntity == undefined) currentEntity = player; // failsafe defaults to player1

        // Handle grenade turns - countdown only while 'active' trait is present.
        // Removing 'active' freezes the countdown but keeps the grenade on the map.
        if (helper.hasTrait(currentEntity, 'explode') && currentEntity.turnsRemaining) {
            if (helper.hasTrait(currentEntity, 'active')) {
                const processGrenadeTurn = () => {
                    currentEntity.turnsRemaining--;

                    if (currentEntity.turnsRemaining <= 0) {
                        currentEntity.hp = 0;
                        EntitySystem.death(currentEntity);
                    }
                    currentEntityTurnsRemaining--;
                };
                this._chainStep(processGrenadeTurn);
            } else {
                // Inactive grenade — consume its turn slot without ticking the fuse
                this._chainStep(() => currentEntityTurnsRemaining--);
            }
            return;
        }

        // Following entities
        if (currentEntity.following && currentEntity.following.hp > 0 && currentEntityTurnsRemaining > 0) {
            const followTarget = currentEntity.following;

            if (calc.distance(currentEntity.x, followTarget.x, currentEntity.y, followTarget.y) <= 1) {
                this._chainStep(() => currentEntityTurnsRemaining--);
                return;
            }

            const siblings = entities.filter(e => e !== currentEntity && e.following === followTarget && e.hp > 0);
            const inCombat = currentEntity.seenX !== undefined && (currentEntity.seenX !== 0 || currentEntity.seenY !== 0);
            const inViewport = this.isInViewport(currentEntity);

            populate.reset();
            populate.walls();
            populate.enemies();
            siblings.forEach(s => { if (pts[s.x]?.[s.y] !== undefined) pts[s.x][s.y] = 1; });

            this._chainStep(() => this.enemyMoveToward(currentEntity, followTarget.x, followTarget.y, siblings));
            return;
        }

        if (!isPlayerControlled(currentEntity) && currentEntityTurnsRemaining > 0) {
            const target = this.pickTarget(currentEntity);
            if (!target) { this._chainStep(() => this.enemyTurn(currentEntity)); return; }
            const dist = calc.distance(currentEntity.x, target.x, currentEntity.y, target.y);
            const effectiveRange = getEntityAttackRange(currentEntity);
            const canSeeTarget = EntitySystem.hasLOS(currentEntity, target.x, target.y);
            const willAttack = EntitySystem.canAttack(currentEntity, target);
            const aggressive = canSeeTarget && helper.hasTrait(currentEntity, 'aggressive');
            const canAbility = k => aggressive && helper.hasTrait(currentEntity, k) && !abilityTypes[k].canUse(currentEntity);
            const dash = {x: target.x * 2 - currentEntity.x, y: target.y * 2 - currentEntity.y};
            const willDash = dist === 1 && canAbility('dashAttack') && helper.inBounds(dash.x, dash.y) && computeDashPath(currentEntity, dash.x, dash.y);
            const gDef = itemTypes.grenade, grenadeIdx = getInventory(currentEntity).findIndex(i => i?.itemType === 'grenade');
            const willThrow = aggressive && !willDash && !(willAttack && canAbility('magDump') && hasAmmo(currentEntity)) && grenadeIdx >= 0 &&
                dist > gDef.damageRadius && dist <= currentEntity.throw_range + gDef.damageRadius;

            const enemyHasSeenPlayer = (currentEntity.seenX !== 0 || currentEntity.seenY !== 0);
            const shouldProcess = this.shouldProcessEntity(currentEntity);
            const isInCombat = enemyHasSeenPlayer || canSeeTarget;

            if (this._panPending) return;
            if (isInCombat && shouldProcess && !this.isInViewport(currentEntity)) {
                this._panPending = true;
                canvas.panTo(currentEntity.x, currentEntity.y, () => this._panPending = false);
                return;
            }

            const show = isInCombat && shouldProcess;
            action.value = show && (willAttack || willThrow) ? 'attack' : 'move';
            window.throwingGrenadeIndex = show && willThrow ? grenadeIdx : undefined;
            if (show) window.cursorWorldPos = willDash ? dash : action.value === 'attack' ? {x: target.x, y: target.y} : {x: currentEntity.x, y: currentEntity.y};
            if (show && willDash) { specialMode = 'dashAttack'; specialModeEntity = currentEntity; }

            if (!willAttack && !willThrow && (canSeeTarget || this.findWeaponToReload(currentEntity) === -1) && show) {
                calc.move(currentEntity);
                const ptx = currentEntity.seenX || target.x, pty = currentEntity.seenY || target.y;
                const previewPath = this.computeEnemyPath(currentEntity, ptx, pty);
                if (previewPath && previewPath.length > 0) {
                    canvas.path(previewPath, currentEntity.x, currentEntity.y, currentEntity);
                    const pv = previewPath.map(p => ({x: p.x, y: p.y}));
                    pv.tx = ptx; pv.ty = pty;
                    currentEntity._previewPath = pv;
                }
            }

            if (isInCombat && shouldProcess) {
                if (!this._enemyActionPending) {
                    this._enemyActionPending = true;
                    setTimeout(() => {
                        window.throwingGrenadeIndex = undefined;
                        if (willDash) specialMode = specialModeEntity = null;
                        try { this.enemyTurn(currentEntity, target, canSeeTarget, dist, effectiveRange); }
                        finally { this._enemyActionPending = false; }
                        update();
                    }, parseInt(document.getElementById('turn-delay').value) || 0);
                }
            } else {
                if (!this._enemyActionPending) {
                    this._enemyActionPending = true;
                    this._chainStep(() => {
                        try { this.enemyTurn(currentEntity, target, canSeeTarget, dist, effectiveRange); }
                        finally { this._enemyActionPending = false; }
                    });
                }
            }
        }

        if (isPlayerControlled(currentEntity) && action.value === "move") {
            calc.move(currentEntity);

            if (window.cursorWorldPos && currentEntityTurnsRemaining > 0 && !adjacentSelect) {
                const endX = window.cursorWorldPos.x;
                const endY = window.cursorWorldPos.y;
                const isValid = valid.find(v => v.x === endX && v.y === endY);

                if (isValid && helper.inBounds(endX, endY)) {
                    const validGrid = createAndFillTwoDArray({rows: size, columns: size, defaultValue: 0});
                    valid.forEach(v => {
                        if (validGrid[v.x] && validGrid[v.x][v.y] !== undefined) validGrid[v.x][v.y] = 1;
                    });
                    validGrid[currentEntity.x][currentEntity.y] = 1;
                    (helper.hasTrait(currentEntity, 'flying') ? entities : allPlayers).forEach(p => {
                        if (p !== currentEntity && p.hp > 0 && validGrid[p.x]?.[p.y] !== undefined) validGrid[p.x][p.y] = 1;
                    });

                    const graph = new Graph(validGrid, {diagonal: true});
                    const pathResult = astar.search(graph, graph.grid[currentEntity.x][currentEntity.y], graph.grid[endX][endY]);
                    if (pathResult && pathResult.length > 0) canvas.path(pathResult, currentEntity.x, currentEntity.y, currentEntity);
                }
            }
        }

        if (action.value === "attack") {
            if (isPlayerControlled(currentEntity)) canvas.attackRangeDim(currentEntity);
            if (window.throwingGrenadeIndex == undefined && !['dashAttack', 'phase'].includes(specialMode)) {
                const cursorX = window.cursorWorldPos.x;
                const cursorY = window.cursorWorldPos.y;
                const targetingTiles = calculateEntityTargeting(currentEntity, cursorX, cursorY);
                if (targetingTiles.length > 0) {
                    if (getWeaponAimStyle(currentEntity) === 'direct') {
                        const isBreach = helper.hasTrait(currentEntity, 'canBreach') || helper.hasTrait(currentEntity, 'canDestroy');
                        canvas.los(targetingTiles, !isBreach, targetingTiles.filter(t => !helper.entityAt(t.x, t.y)));
                        const cursorInPath = targetingTiles.some(t => t.x === cursorX && t.y === cursorY);
                        const atCursor = cursorInPath ?
                            helper.entityAt(cursorX, cursorY) : null;
                        if (atCursor) {
                            canvas.crosshair(atCursor.x, atCursor.y);
                        } else {
                            for (const tile of targetingTiles) {
                                const wallHere = wallAt(tile.x, tile.y);
                                const found = helper.entityAt(tile.x, tile.y);
                                if (found) { canvas.crosshair(found.x, found.y); break; }
                                if (isBreach && wallHere) { canvas.crosshair(tile.x, tile.y); break; }
                            }
                        }
                    } else if (getWeaponAimStyle(currentEntity) === 'area') {
                        // Draw crosshairs only on blast-area tiles (not pure travel-path tiles).
                        // Path tiles that happen to fall inside the blast circle also qualify.
                        const areaRadius = currentEntity.equipment?.weapon
                            ? getItemDef(currentEntity.equipment.weapon)?.areaRadius || 2 : 2;
                        const center = (() => {
                            let p = line({x: currentEntity.x, y: currentEntity.y}, {x: cursorX, y: cursorY});
                            p = clipPathAtWall(p, helper.hasTrait(currentEntity, 'canDestroy') || helper.hasTrait(currentEntity, 'canBreach'));
                            const range = getEntityAttackRange(currentEntity);
                            p = p.length > range + 1 ? p.slice(1, range + 1) : p.slice(1);
                            return p.length > 0 ? p[p.length - 1] : {x: cursorX, y: cursorY};
                        })();
                        const blastAreaTiles = collectAreaTiles(center.x, center.y, areaRadius);
                        const blastSet = new Set(blastAreaTiles.map(t => t.x + ',' + t.y));
                        blastSet.add(center.x + ',' + center.y);
                        const blastTiles = targetingTiles.filter(t => blastSet.has(t.x + ',' + t.y));
                        canvas.los(targetingTiles, false, blastTiles);
                        canvas.grenadeOutline({x: center.x, y: center.y, _radius: areaRadius});
                    } else {
                        canvas.los(targetingTiles, false);
                    }
                    if (getWeaponAimStyle(currentEntity) !== 'area' && !['donor', 'shield', 'detonate'].includes(specialMode))
                        getTargetedEntities(currentEntity, cursorX, cursorY).filter(e => e !== currentEntity && e.hp > 0)
                            .forEach(e => canvas.hitLabel(e.x, e.y, calc.hitChance(currentEntity, e)));
                }
            }
        }
    },

    isInViewport: function(entity) {
        return entity.x >= camera.x && entity.x <= camera.x + viewportWidth - 1 &&
               entity.y >= camera.y && entity.y <= camera.y + viewportHeight - 1;
    },

    checkEnemyLOS: function() {
        this.updateAwarenessCache();

        const spottedSquadMembers = new Set(); // players whose squad was just dissolved this call

        allEnemies.forEach(enemy => {
            if (enemy.hp < 1 || helper.isGrenadeEntity(enemy)) return;
            if (isPlayerControlled(enemy)) return; // player-trait entities can live in allEnemies; don't treat them as observers
            if (!this.shouldProcessEntity(enemy)) {
                enemy.seenX = enemy.seenY = enemy.huntingTurns = 0;
                if (enemy.lastAttacker) enemy.lastAttacker = null;
                return;
            }

            let closestVisible = null;
            let closestDist = Infinity;
            const visiblePlayers = this._visibleCache.get(enemy) || [];
            for (let pe of visiblePlayers) {
                const d = calc.distance(enemy.x, pe.x, enemy.y, pe.y);
                if (d < closestDist) { closestDist = d; closestVisible = pe; }
            }

            if (closestVisible) {
                const wasUnaware = (enemy.seenX === 0 && enemy.seenY === 0);
                enemy.seenX = closestVisible.x;
                enemy.seenY = closestVisible.y;

                // Dissolve every visible squad whose chain is still intact.
                visiblePlayers.forEach(seen => {
                    const allPlayerTrait = allEntities().filter(isPlayerControlled);
                    const squadIntact = !!seen.following || allPlayerTrait.some(p => p.following === seen);
                    if (!squadIntact) return;
                    const spottedRoot = seen.following || seen;
                    // Record the spotted squad's members (root first) before clearing follows
                    spottedSquadMembers.add(spottedRoot);
                    allPlayerTrait.forEach(p => {
                        if (p.following === spottedRoot) spottedSquadMembers.add(p);
                    });
                    allPlayerTrait.forEach(p => {
                        if (p.following && (p === spottedRoot || p.following === spottedRoot || p === seen)) {
                            console.log(p.name + " stopped following " + p.following.name + ".");
                            p.following = null;
                            p.has_acted = false;
                        }
                    });
                });

                if (wasUnaware) {
                    if (enemy.following) {
                        console.log(enemy.name + " stopped following " + enemy.following.name + ".");
                        enemy.following = null;
                    }
                    allEnemies.forEach(e => {
                        if (e.following === enemy) {
                            console.log(e.name + " stopped following " + enemy.name + ".");
                            e.following = null;
                        }
                    });
                }
            }
        });

        if (spottedSquadMembers.size > 0) {
            const activeEntity = (currentEntityIndex >= 0) ? entities[currentEntityIndex] : null;
            const allPlayerTrait = allEntities().filter(isPlayerControlled);
            // Still-in-cover players: those whose chain is still intact AND not in the newly-spotted set
            const inCover = allPlayerTrait.filter(p =>
                !spottedSquadMembers.has(p) &&
                (p.following || allPlayerTrait.some(o => o.following === p))
            );
            // Already-engaged players: trait-players not in cover and not in newly-spotted set
            const previouslyEngaged = allPlayerTrait.filter(p =>
                !spottedSquadMembers.has(p) && !inCover.includes(p)
            );
            const newlySpotted = [...spottedSquadMembers]; // Set preserves insertion order (root first)
            // Visible-to-newly-spotted enemies
            const visibleEnemies = allEnemies.filter(e =>
                !isPlayerControlled(e) && e.hp > 0 &&
                newlySpotted.some(sp => EntitySystem.hasLOS(e, sp.x, sp.y))
            );
            const remainingEnemies = allEnemies.filter(e =>
                !isPlayerControlled(e) && !visibleEnemies.includes(e)
            );
            allPlayers.length = 0;
            allPlayers.push(...previouslyEngaged, ...newlySpotted);
            allEnemies.length = 0;
            allEnemies.push(...visibleEnemies, ...inCover, ...remainingEnemies);
            // Re-anchor currentEntityIndex on the active entity in the rebuilt entities order
            if (activeEntity) {
                const newPlayersIdx = allPlayers.indexOf(activeEntity);
                if (newPlayersIdx >= 0) {
                    currentEntityIndex = newPlayersIdx;
                } else {
                    const newEnemiesIdx = allEnemies.indexOf(activeEntity);
                    if (newEnemiesIdx >= 0) currentEntityIndex = allPlayers.length + newEnemiesIdx;
                }
            }
        }
    },

    tryThrowGrenade: function(entity, targetX, targetY) {
        let aimX = targetX, aimY = targetY;
        const dist = calc.distance(entity.x, targetX, entity.y, targetY);
        if (dist > entity.throw_range) {
            const path = line({x: entity.x, y: entity.y}, {x: targetX, y: targetY});
            const aim = path[Math.min(path.length - 1, entity.throw_range)];
            aimX = aim.x; aimY = aim.y;
        }
        const liveIdx = getOrActivateGrenade(entity);
        if (liveIdx < 0) return false;
        return throwItem(entity, liveIdx, aimX, aimY);
    },

    // Drops one live grenade in place without calling update() to avoid re-entering enemyTurn via turns.check()
    _defenderDropGrenade: function(entity) {
        if (entity._droppedGrenadeThisRound) return null;
        const liveIdx = getOrActivateGrenade(entity);
        if (liveIdx < 0) return null;
        const inv = getInventory(entity);
        const def = getItemDef(inv[liveIdx]);
        const grenade = {
            name: "Grenade", hp: 1,
            x: entity.x, y: entity.y,
            range: 0, attack_range: 0, turns: 1,
            turnsRemaining: inv[liveIdx].turnsRemaining,
            _damage: def.damage, _radius: def.damageRadius,
            inventory: [], traits: ['explode', 'active', ...def.traits]
        };
        allEnemies.push(grenade);
        inv[liveIdx] = null;
        entity._droppedGrenadeThisRound = true;
        console.log(entity.name + " drops a live grenade!");
        return grenade;
    },

    decideWeapon: function(entity, dist) {
        const inv = entity.inventory;
        if (!inv) return;
        const equipped = getItemDef(entity.equipment?.weapon);
        const wantMelee = dist <= 1;
        if (equipped && (equipped.aimStyle === 'melee') === wantMelee) return;
        let anyIdx = -1, loadedIdx = -1;
        for (let i = 0; i < inv.length; i++) {
            const def = getItemDef(inv[i]);
            if (!def || def.type !== 'equipment' || def.slot !== 'weapon' || (def.aimStyle === 'melee') !== wantMelee) continue;
            if (anyIdx < 0) anyIdx = i;
            const ammo = inv[i].currentAmmo !== undefined ? inv[i].currentAmmo : def.maxAmmo;
            if (loadedIdx < 0 && (def.maxAmmo === undefined || ammo > 0)) loadedIdx = i;
        }
        const pick = loadedIdx >= 0 ? loadedIdx : anyIdx;
        if (pick >= 0) equipItem(entity, pick);
    },

    findWeaponWithAmmo: function(entity) {
        if (!entity.inventory) return -1;
        for (let i = 0; i < entity.inventory.length; i++) {
            const item = entity.inventory[i];
            if (!item) continue;
            const itemDef = getItemDef(item);
            if (itemDef && itemDef.type === "equipment" && itemDef.slot === "weapon") {
                if (itemDef.maxAmmo === undefined) return i;
                const currentAmmo = item.currentAmmo !== undefined ? item.currentAmmo : itemDef.maxAmmo;
                if (currentAmmo > 0) return i;
            }
        }
        return -1;
    },

    findWeaponToReload: function(entity) {
        if (!entity.inventory) return -1;
        if (entity.equipment?.weapon) {
            const weapon = entity.equipment.weapon;
            const weaponDef = getItemDef(weapon);
            if (weaponDef.maxAmmo === Infinity) return -1;
            if (weaponDef.maxAmmo !== undefined) {
                const currentAmmo = weapon.currentAmmo !== undefined ? weapon.currentAmmo : weaponDef.maxAmmo;
                if (currentAmmo < weaponDef.maxAmmo) return -2;
            }
        }
        for (let i = 0; i < entity.inventory.length; i++) {
            const item = entity.inventory[i];
            if (!item) continue;
            const itemDef = getItemDef(item);
            if (itemDef && itemDef.type === "equipment" && itemDef.slot === "weapon" && itemDef.maxAmmo !== undefined && itemDef.maxAmmo !== Infinity) {
                const currentAmmo = item.currentAmmo !== undefined ? item.currentAmmo : itemDef.maxAmmo;
                if (currentAmmo < itemDef.maxAmmo) return i;
            }
        }
        return -1;
    },

    pickTarget: function(entity) {
        let playerEntities = entities.filter(e => isPlayerControlled(e) && e.hp > 0);
        if (playerEntities.length === 0) return null;
        const visible = specialMode === 'peek' ? playerEntities.filter(e => EntitySystem.hasLOS(entity, e.x, e.y) && EntitySystem.canAttack(entity, e)) : [];
        if (visible.length) playerEntities = visible;

        const closest = playerEntities.reduce((best, e) =>
            calc.distance(entity.x, e.x, entity.y, e.y) < calc.distance(entity.x, best.x, entity.y, best.y) ? e : best
        );

        if (helper.hasTrait(entity, 'aggressive') && entity.lastAttacker && isPlayerControlled(entity.lastAttacker)) {
            const attacker = playerEntities.find(e => e === entity.lastAttacker);
            if (attacker) return attacker;
        }

        return closest;
    },

    tryUseAbility: function(entity, keys, target, canSeeTarget, dist) {
        const behavior = helper.hasTrait(entity, 'aggressive') ? 'offensive' :
                         helper.hasTrait(entity, 'defensive') ? 'defensive' : 'default';
        for (const key of keys) {
            const def = abilityTypes[key];
            if (!def || (def.type !== behavior && def.type !== 'default') || !helper.hasTrait(entity, key)) continue;
            if (key !== 'donor' && def.canUse(entity)) continue;

            if (key === 'dashAttack' && dist === 1) {
                const dx = target.x + (target.x - entity.x), dy = target.y + (target.y - entity.y);
                if (helper.inBounds(dx, dy) &&
                    !helper.tileBlocked(dx, dy, false, entity) && computeDashPath(entity, dx, dy)) {
                    useSpecialMode(entity, key);
                    executeAbility(key, entity, dx, dy);
                    return true;
                }
            }

            if (key === 'magDump' && canSeeTarget && hasAmmo(entity) &&
                dist <= getEntityAttackRange(entity)) {
                useSpecialMode(entity, key);
                executeAbility(key, entity, target.x, target.y);
                return true;
            }

            if (key === 'donor' && entity.hp > donorAmount) {
                const allies = entities.filter(e => canDonateTo(entity, e) && e.hp < (e.maxHp ?? Infinity) && e.hp <= entity.hp)
                    .sort((a, b) => a.hp - b.hp);
                for (const ally of allies) {
                    if (calc.distance(entity.x, ally.x, entity.y, ally.y) === 1) {
                        useSpecialMode(entity, key);
                        executeAbility(key, entity, ally.x, ally.y);
                        return true;
                    }
                    if (EntitySystem.calculateMovement(entity)
                        .some(m => calc.distance(m.x, ally.x, m.y, ally.y) === 1)) {
                        this.enemyMoveToward(entity, ally.x, ally.y, [], true);
                        return true;
                    }
                }
            }

            if (key === 'shield' && currentEntityTurnsRemaining === def.ap) {
                const threat = (entity.lastAttacker && entity.lastAttacker.hp > 0 &&
                    EntitySystem.hasLOS(entity, entity.lastAttacker.x, entity.lastAttacker.y)) ? entity.lastAttacker :
                    entities.find(e => e.hp > 0 && !helper.isGrenadeEntity(e) &&
                        isPlayerControlled(e) !== isPlayerControlled(entity) &&
                        EntitySystem.hasLOS(entity, e.x, e.y));
                if (threat) {
                    const tile = line({x: entity.x, y: entity.y}, {x: threat.x, y: threat.y})[1];
                    if (tile && def.validate(entity, tile.x, tile.y)) {
                        useSpecialMode(entity, key);
                        executeAbility(key, entity, tile.x, tile.y);
                        return true;
                    }
                }
            }

            if (key === 'charm' && entity.hp <= charmHpThreshold && hasAmmo(entity)) {
                const seen = entities.filter(e => e !== entity && e.hp > 0 && !helper.isGrenadeEntity(e) &&
                    isPlayerControlled(e) !== isPlayerControlled(entity) &&
                    EntitySystem.hasLOS(entity, e.x, e.y));
                const seenAllies = entities.filter(e => canDonateTo(entity, e) &&
                    EntitySystem.hasLOS(entity, e.x, e.y));
                if (seen.length > seenAllies.length) {
                    const range = getEntityAttackRange(entity);
                    const victim = seen.filter(e => calc.distance(entity.x, e.x, entity.y, e.y) <= range)
                        .sort((a, b) => calc.distance(entity.x, a.x, entity.y, a.y) -
                                        calc.distance(entity.x, b.x, entity.y, b.y))[0];
                    if (victim) {
                        useSpecialMode(entity, key);
                        executeAbility(key, entity, victim.x, victim.y);
                        return true;
                    }
                }
            }
        }
        return false;
    },

    enemyTurn: function(entity, target, canSeeTarget, dist, effectiveRange) {
        if (entity.hp < 1) { currentEntityTurnsRemaining = 0; return; }

        if (target === undefined || typeof target !== 'object' || target === null || typeof target.x !== 'number') {
            target = this.pickTarget(entity);
            if (!target) { currentEntityTurnsRemaining--; return; }
            dist = calc.distance(entity.x, target.x, entity.y, target.y);
            canSeeTarget = EntitySystem.hasLOS(entity, target.x, target.y);
        }

        this.decideWeapon(entity, dist);
        effectiveRange = getEntityAttackRange(entity);

        if (specialMode === 'peek') {
            if (!canSeeTarget || !EntitySystem.canAttack(entity, target) || !this.attack(entity, target.x, target.y)) exitSpecialMode();
            return;
        }

        if ((canSeeTarget || entity.seenX !== 0 || entity.seenY !== 0) &&
            this.tryUseAbility(entity, ['donor', 'charm'], target, canSeeTarget, dist)) return;

        if (helper.hasTrait(entity, 'defensive') && entity.lastAttacker) {
            calc.move(entity);
            const attackerPos = entity.lastAttacker;
            const blastRadius = itemTypes.grenade.damageRadius;

            // Close an adjacent door that breaks LOS first — no grenade needed
            if (EntitySystem.hasLOS(entity, attackerPos.x, attackerPos.y)) {
                const doorToClose = helper.getAdjacentTiles(entity.x, entity.y, false)
                    .map(t => wallAt(t.x, t.y))
                    .filter(w => w?.type === 'door' && w.open)
                    .find(door => {
                        door.open = false;
                        const blocks = !EntitySystem.hasLOS(entity, attackerPos.x, attackerPos.y);
                        door.open = true;
                        return blocks;
                    });
                if (doorToClose) {
                    doorToClose.open = false;
                    console.log(entity.name + " closed a door");
                    const inv = getInventory(entity);
                    const keySlot = inv.findIndex(i => i && i.itemType === 'key');
                    if (keySlot >= 0 && inv[keySlot].quantity >= 2) lockDoorWithKey(entity, doorToClose);
                    currentEntityTurnsRemaining--;
                    return;
                }
            }


            const exposed = EntitySystem.hasLOS(entity, attackerPos.x, attackerPos.y);
            const activeGrenades = allEnemies.filter(e => helper.isGrenadeEntity(e) && helper.hasTrait(e, 'active') && e.hp > 0);
            if ((exposed || !entity.phased) && helper.hasTrait(entity, 'phase') && !abilityTypes.phase.canUse(entity)) {
                const p = abilityTypes.phase.targets(entity).find(t => !EntitySystem.hasLOS(t, attackerPos.x, attackerPos.y) &&
                    !activeGrenades.some(g => calc.distance(t.x, g.x, t.y, g.y) <= blastRadius));
                if (p) {
                    entity.phased = true;
                    executeAbility('phase', entity, p.x, p.y);
                    return;
                }
            }
            if (!exposed) {
                entity.phased = false;
                entity.lastAttacker = null;
                currentEntityTurnsRemaining--;
                console.log(entity.name + " hides...");
                return;
            }

            // Cover search: entity.range * 2 radius, hard geometry only (doors forced open), outside all blast zones
            const searchRadius = entity.range * 2;
            const closedDoors  = walls.filter(w => w.type === 'door' && !w.open);
            closedDoors.forEach(d => { d.open = true; });
            let cover = null, coverDist = Infinity;
            for (let x = Math.max(0, entity.x - searchRadius); x <= Math.min(size - 1, entity.x + searchRadius); x++) {
                for (let y = Math.max(0, entity.y - searchRadius); y <= Math.min(size - 1, entity.y + searchRadius); y++) {
                    if (helper.tileBlocked(x, y, false, entity) || (x === entity.x && y === entity.y)) continue;
                    if (EntitySystem.hasLOS({x, y}, attackerPos.x, attackerPos.y)) continue;
                    if (activeGrenades.some(g => calc.distance(x, g.x, y, g.y) <= blastRadius)) continue;
                    const d = calc.distance(entity.x, x, entity.y, y);
                    if (d < coverDist) { coverDist = d; cover = {x, y}; }
                }
            }
            closedDoors.forEach(d => { d.open = false; });

            const canEscape = EntitySystem.canMoveOutsideRadius(entity, entity.x, entity.y, blastRadius);

            if (cover) {
                const dropped = (canEscape && exposed && (entity.x !== cover.x || entity.y !== cover.y)) ? this._defenderDropGrenade(entity) : null;
                this.enemyMoveToward(entity, cover.x, cover.y, [], true, dropped);

                if (entity.x === cover.x && entity.y === cover.y) {
                    entity.lastAttacker = null;
                    currentEntityTurnsRemaining--;
                    console.log(entity.name + " hides...");
                }
                return;
            }
        }

        if (this.tryUseAbility(entity, ['shield'], target, canSeeTarget, dist)) return;

        if (canSeeTarget) {
            entity.seenX = target.x;
            entity.seenY = target.y;
            if (entity.huntingTurns !== undefined) entity.huntingTurns = 0;

            if (helper.hasTrait(entity, 'defensive')) {
                const inBlast = allEnemies.some(e =>
                    helper.isGrenadeEntity(e) && helper.hasTrait(e, 'active') && e.hp > 0 &&
                    calc.distance(entity.x, e.x, entity.y, e.y) <= itemTypes.grenade.damageRadius
                );
                if (inBlast) { currentEntityTurnsRemaining--; return; }
            }

            if (helper.hasTrait(entity, 'aggressive')) {
                if (this.tryUseAbility(entity, ['dashAttack', 'magDump'], target, canSeeTarget, dist)) return;
                const gDef = itemTypes.grenade;
                if (dist > gDef.damageRadius && dist <= entity.throw_range + gDef.damageRadius) {
                    if (this.tryThrowGrenade(entity, target.x, target.y)) {
                        currentEntityTurnsRemaining--;
                        return;
                    }
                }
            }

            if (dist <= effectiveRange) {
                if (!hasAmmo(entity)) {
                    if (helper.hasTrait(entity, 'aggressive')) {
                        const weaponIndex = this.findWeaponWithAmmo(entity);
                        if (weaponIndex >= 0) {
                            if (typeof equipItem !== 'undefined') {
                                equipItem(entity, weaponIndex);
                                currentEntityTurnsRemaining--;
                                //console.log(entity.name + " switched weapons!");
                                return;
                            }
                        }
                    }
                    if (reloadWeapon(entity)) currentEntityTurnsRemaining--;
                    return;
                }
                if (EntitySystem.attack(entity, target.x, target.y)) currentEntityTurnsRemaining--;
            } else {
                this.enemyMoveToward(entity, target.x, target.y, [], !helper.hasTrait(entity, 'default'));
            }
        } else {
            if ((entity.seenX || entity.seenY) && hasAmmo(entity)) {
                if (EntitySystem.canAttack(entity, target) && this.attack(entity, target.x, target.y)) return;
                const tile = helper.hasTrait(entity, 'defensive') && !abilityTypes.peek.canUse(entity) &&
                    !EntitySystem.hasLOS(entity, entity.seenX, entity.seenY) &&
                    EntitySystem.calculateMovement({...entity, range: Math.floor(entity.range / 2)}).find(t =>
                        calc.distance(t.x, entity.seenX, t.y, entity.seenY) <= effectiveRange &&
                        EntitySystem.hasLOS(t, entity.seenX, entity.seenY));
                if (tile) {
                    useSpecialMode(entity, 'peek');
                    return peekTo(tile);
                }
            }

            const weaponToReload = this.findWeaponToReload(entity);
            if (weaponToReload === -2) {
                if (reloadWeapon(entity)) { currentEntityTurnsRemaining--; return; }
            } else if (weaponToReload >= 0) {
                if (typeof equipItem !== 'undefined') {
                    equipItem(entity, weaponToReload);
                    currentEntityTurnsRemaining--;
                    return;
                }
            }

            if (entity.seenX !== 0 || entity.seenY !== 0) {
                if (entity.x === entity.seenX && entity.y === entity.seenY) {
                    // Check for an adjacent closed door — player may have ducked behind it
                    const adjacentDoor = helper.getAdjacentTiles(entity.seenX, entity.seenY, false) // uses seenX/Y? seems to work though...
                        .map(t => wallAt(t.x, t.y))
                        .find(w => w?.type === 'door' && !w.open);
                    if (adjacentDoor) {
                        tryOpenDoor(entity, adjacentDoor);
                        return;
                    }
                    if (helper.hasTrait(entity, 'aggressive')) {
                        if (entity.huntingTurns === undefined) entity.huntingTurns = 0;
                        if (entity.huntingTurns < entity.turns) {
                            const searchRadius = entity.attack_range;
                            const hidingSpots = [];
                            for (let x = Math.max(0, entity.x - searchRadius); x <= Math.min(size - 1, entity.x + searchRadius); x++) {
                                for (let y = Math.max(0, entity.y - searchRadius); y <= Math.min(size - 1, entity.y + searchRadius); y++) {
                                    if (helper.tileBlocked(x, y, false, entity)) continue;
                                    if (x === entity.x && y === entity.y) continue;
                                    if (!EntitySystem.hasLOS({x: entity.x, y: entity.y}, x, y)) {
                                        hidingSpots.push({ x, y, distance: calc.distance(entity.x, x, entity.y, y) });
                                    }
                                }
                            }
                            if (hidingSpots.length > 0) {
                                hidingSpots.sort((a, b) => a.distance - b.distance);
                                const t = hidingSpots[Math.floor(Math.random() * Math.min(3, hidingSpots.length))];
                                this.enemyMoveToward(entity, t.x, t.y, [], true);
                                entity.huntingTurns++;
                                return;
                            }
                        }
                    }
                    entity.seenX = 0;
                    entity.seenY = 0;
                    entity.huntingTurns = 0;
                    this.enemyRandomMove(entity);
                } else {
					// COMMENTED OUT BECAUSE IT WAS CAUSING A BUG
                    // Aggressive: check if a closed door is blocking the path to seenX/seenY
                    /*if (helper.hasTrait(entity, 'aggressive')) {
                        const pathToTarget = line({x: entity.x, y: entity.y}, {x: entity.seenX, y: entity.seenY});
                        const blockingDoor = pathToTarget.slice(1).map(t => wallAt(t.x, t.y)).find(w => w?.type === 'door' && !w.open);
                        if (blockingDoor) {
                            this.enemyMoveToward(entity, blockingDoor.x, blockingDoor.y, [], true);
                            if (entity.x === blockingDoor.x && entity.y === blockingDoor.y ||
                                calc.distance(entity.x, blockingDoor.x, entity.y, blockingDoor.y) <= 1) {
                                tryOpenDoor(entity, blockingDoor);
                                return;
                            }
                            return;
                        }
                    } */
                    const step = line({x: entity.x, y: entity.y}, {x: entity.seenX, y: entity.seenY})[1];
                    const p = step && {x: step.x * 2 - entity.x, y: step.y * 2 - entity.y};
                    if (p && helper.hasTrait(entity, 'phase') && !abilityTypes.phase.canUse(entity) && abilityTypes.phase.validate(entity, p.x, p.y)) {
                        const g = this.enemyGraph(entity, entity.seenX, entity.seenY);
                        const ap = (x, y) => x === entity.seenX && y === entity.seenY ? 0 :
                            Math.ceil((astar.search(g, g.grid[x][y], g.grid[entity.seenX][entity.seenY], { heuristic: astar.heuristics.diagonal }).length || Infinity) / entity.range);
                        if (2 + ap(p.x, p.y) < ap(entity.x, entity.y)) {
                            executeAbility('phase', entity, p.x, p.y);
                            return;
                        }
                    }
                    this.enemyMoveToward(entity, entity.seenX, entity.seenY, [], !helper.hasTrait(entity, 'default'));
                }
            } else {
                this.enemyRandomMove(entity);
            }
        }
    },

    enemyRandomMove: function(entity) { // only move 1 tiles randomly, fire check should be fine for the time being
        const moves = [[-1,-1],[0,-1],[1,-1],[-1,0],[0,0],[1,0],[-1,1],[0,1],[1,1]];
        for (let i = moves.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [moves[i], moves[j]] = [moves[j], moves[i]];
        }
        for (let [dx, dy] of moves) {
            const newX = entity.x + dx;
            const newY = entity.y + dy;
            if (!helper.inBounds(newX, newY)) continue;
            const isWall = helper.wallBlocks(wallAt(newX, newY), entity);
            const isOccupied = helper.entityAt(newX, newY, e => e !== entity && !helper.isGrenadeEntity(e));
            if (!isWall && !isOccupied && entity.range > 0) {
                entity.x = newX;
                entity.y = newY;
                helper.tileEffects(entity, newX, newY);
                break;
            }
        }
        currentEntityTurnsRemaining--;
    },

    enemyMove: function(entity) {
        this.enemyRandomMove(entity);
    },

    enemyGraph: function(entity, targetX, targetY, passable = []) {
        populate.reset();
        populate.walls(entity);
        const graph = new Graph(pts, { diagonal: true });
        const fly = helper.hasTrait(entity, 'flying');
        const hasKey = getInventory(entity).some(i => i && i.itemType === 'key');
        walls.forEach(w => {
            if (w.type === 'door' && !w.open && (!w.locked || hasKey) && graph.grid[w.x]?.[w.y]) graph.grid[w.x][w.y].weight = 1;
        });
        const tw = wallAt(targetX, targetY);
        if (!tw || ['water', 'fire', 'door'].includes(tw.type)) graph.grid[targetX][targetY].weight ||= 1;
        entities.forEach(e => {
            if (!fly && e !== entity && e.hp > 0 && !helper.isGrenadeEntity(e) && !(e.x === targetX && e.y === targetY)) {
                if (passable.some(p => p.x === e.x && p.y === e.y)) return;
                if (graph.grid[e.x]?.[e.y]) graph.grid[e.x][e.y].weight = 0;
            }
        });
        return graph;
    },

    computeEnemyPath: function(entity, targetX, targetY) {
        if (!pts || !helper.inBounds(targetX, targetY)) return [];

        const graph = this.enemyGraph(entity, targetX, targetY);

        if (!graph.grid[entity.x]?.[entity.y] || !graph.grid[targetX]?.[targetY]) return [];

        const path = astar.search(
            graph,
            graph.grid[entity.x][entity.y],
            graph.grid[targetX][targetY],
            { closest: true, heuristic: astar.heuristics.diagonal }
        );

        if (!path || path.length === 0) return [];

        let distanceMoved = 0, end = 0;
        const trimmed = [];
        const fly = helper.hasTrait(entity, 'flying');
        for (let step of path) {
            const w = wallAt(step.x, step.y);
            const stepCost = w?.type === 'water' && !fly ? 2 : 1;
            if (distanceMoved + stepCost <= entity.range) {
                const occupied = helper.entityAt(step.x, step.y, e => e !== entity && !helper.isGrenadeEntity(e));
                const isWall = w?.type !== 'door' && helper.wallBlocks(w, entity);
                if (isWall || (occupied && !fly)) break;
                trimmed.push(step);
                distanceMoved += stepCost;
                if (!occupied) end = trimmed.length;
                if (w?.type === 'door' && !w.open) break;
            } else break;
        }
        return trimmed.slice(0, end);
    },

    enemyMoveToward: function(entity, targetX, targetY, passable = [], avoidGrenades = false, excludeGrenade = null) {
        if (!pts) { currentEntityTurnsRemaining--; return; }
        if (!helper.inBounds(targetX, targetY)) {
            entity.seenX = 0; entity.seenY = 0;
            currentEntityTurnsRemaining--;
            return;
        }

        const pv = entity._previewPath;
        entity._previewPath = null;
        const blastTileSet = new Set();
        let path = (pv && pv.length && !passable.length && !avoidGrenades && pv.tx === targetX && pv.ty === targetY) ? pv : null;

        if (!path) {
            const diagonalGraph = this.enemyGraph(entity, targetX, targetY, passable);

            if (avoidGrenades) {
                const grenadeRadius = itemTypes.grenade.damageRadius;
                allEnemies.filter(e => e !== excludeGrenade && helper.isGrenadeEntity(e) && helper.hasTrait(e, 'active') && e.hp > 0).forEach(e => {
                    collectAreaTiles(e.x, e.y, grenadeRadius).forEach(t => {
                        blastTileSet.add(t.x + ',' + t.y);
                        if (diagonalGraph.grid[t.x]?.[t.y]) diagonalGraph.grid[t.x][t.y].weight = 0;
                    });
                });
            }

            if (!diagonalGraph.grid[entity.x]?.[entity.y] || !diagonalGraph.grid[targetX]?.[targetY]) {
                entity.seenX = 0; entity.seenY = 0;
                currentEntityTurnsRemaining--;
                return;
            }

            path = astar.search(
                diagonalGraph,
                diagonalGraph.grid[entity.x][entity.y],
                diagonalGraph.grid[targetX][targetY],
                { closest: true, heuristic: astar.heuristics.diagonal }
            );
        }

        if (!path || path.length === 0) {
            entity.seenX = 0; entity.seenY = 0;
            this.enemyRandomMove(entity);
            return;
        }

        let distanceMoved = 0;
        let currentX = entity.x;
        let currentY = entity.y;
        const fly = helper.hasTrait(entity, 'flying');

        // Walk the path tile by tile, applying tile effects at every step
        for (let step of path) {
            const w = wallAt(step.x, step.y);
            const stepCost = w?.type === 'water' && !fly ? 2 : 1;
            if (distanceMoved + stepCost > entity.range) break;

            const occupied = helper.entityAt(step.x, step.y, e => e !== entity && !helper.isGrenadeEntity(e));
            if (!occupied && w?.type === 'door' && !w.open) {
                if (tryOpenDoor(entity, w) && !w.open) tryOpenDoor(entity, w);
                break;
            }
            const isWall = helper.wallBlocks(w, entity);

            if (isWall || (occupied && !fly)) break;

            if (avoidGrenades && blastTileSet.has(step.x + ',' + step.y)) break;

            helper.tileEffects(entity, step.x, step.y);

            distanceMoved += stepCost;
            if (occupied) continue;
            currentX = step.x;
            currentY = step.y;
        }

        // Apply final position only if not landing in a blast zone
        if (!blastTileSet.has(currentX + ',' + currentY)) {
            entity.x = currentX;
            entity.y = currentY;
        }

        currentEntityTurnsRemaining--;
    },

    move: function(entity, x, y) {
        if (EntitySystem.moveEntity(entity, x, y)) {
            currentEntityTurnsRemaining--;

            // Move all followers toward this entity on the same action
            const followers = entities.filter(e => e.following === entity && e.hp > 0);
            if (followers.length) {
                populate.reset();
                populate.walls();
                populate.enemies();
                followers.forEach(f => { if (pts[f.x]?.[f.y] !== undefined) pts[f.x][f.y] = 1; });
                followers.forEach(f => this.enemyMoveToward(f, entity.x, entity.y, followers));
                // enemyMoveToward decrements currentEntityTurnsRemaining each call — undo those
                currentEntityTurnsRemaining += followers.length;
            }

            if (isPlayerControlled(entity)) this.checkEnemyLOS();
            update();

            if (isPlayerControlled(entity) && window.cursorWorldPos && cursorVisible) {
                window.savedCursorScreenX = window.cursorWorldPos.x - camera.x;
                window.savedCursorScreenY = window.cursorWorldPos.y - camera.y;
            }
        }

        if (currentEntityIndex < 0 || !isPlayerControlled(entities[currentEntityIndex])) return;

        if (!keyboardMode && mouse_pos.clientX && mouse_pos.clientY) {
            const evt = new MouseEvent('mousemove', {
                clientX: mouse_pos.clientX,
                clientY: mouse_pos.clientY
            });
            input.mouse(evt);
        }
    },

    endPeek: function() {
        Object.assign(specialModeEntity, {x: peekStartX, y: peekStartY});
        specialMode = specialModeEntity = null;
        action.disabled = false;
    },

    attack: function(entity, x, y) {
        if (!EntitySystem.attack(entity, x, y)) return false;
        if (specialMode === 'peek') this.endPeek();
        helper.tileEffects(entity);
        currentEntityTurnsRemaining--;
        return true;
    }
};