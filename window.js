// WINDOW.JS: SIMPLE WINDOW SYSTEM FOR CANVAS UI

var activeWindow = null;
var activeContextMenu = null;

// Window sprites keep their unzoomed size.
function winTileSize() {
    return isZoomedOut ? tileSize * 2 : tileSize;
}

var WindowSystem = {
    closeHint: "Press ESC or click outside to close",

    open: function(win) {
        win.parent = activeWindow;
        activeWindow = win;
        update();
    },

    close: function() {
        activeWindow = activeWindow?.parent || null;
        isAiming = false;
        update();
    },

    draw: function(win = activeWindow) {
        if (win) {
            if (win.parent) this.draw(win.parent);

            ctx.fillStyle = "rgba(0, 0, 0, 0.7)";
            ctx.fillRect(0, 0, c.width, c.height);

            if (!win.isExamineWindow) {
                ctx.fillStyle = "#000000";
                ctx.fillRect(win.x, win.y, win.width, win.height);
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 2;
                ctx.strokeRect(win.x, win.y, win.width, win.height);
            }

            win.cells = [];
            if (win.isExamineWindow) this.drawExamineWindow(win);
            else if (win.isTraitsWindow) this.drawTraitsWindow(win);
            else this.drawPickupWindow(win);

            const T = winTileSize();
            win.cells.forEach((cell, i) => {
                const lit = i === win.hoverCell || win.linkedCells?.includes(cell);
                canvas.itemSlot(cell.item, cell.x, cell.y, T);
                ctx.strokeStyle = lit ? "rgba(255, 255, 0, 1)" : "#ffffff";
                ctx.lineWidth = lit ? 2 : 1;
                ctx.strokeRect(cell.x + 0.5, cell.y + 0.5, T - 1, T - 1);
            });

            if (!win.isTraitsWindow) {
                ctx.fillStyle = "#888888";
                ctx.font = "12px monospace";
                ctx.textAlign = "center";
                ctx.fillText(this.closeHint, win.x + win.width / 2, win.y + win.height - 12);
            }

            if (win.barY) canvas.itemTitle(win.cells[win.hoverCell]?.item, null, win.x + win.padding, win.barY, win.width - win.padding * 2, win.barTitle);
        }

        if (activeContextMenu && win === activeWindow) this.drawContextMenu();
    },

    itemLines: function(header, items) {
        return [header].concat(items.map(item => "  - " + getItemLabel(item)));
    },

    // Uppercases a title, except anything in parentheses.
    heading: text => text.replace(/^[^(]+/, s => s.toUpperCase()),

    // Adds cells ({x, y, item, ...}) in a grid; returns rows used.
    layoutCells: function(win, cells, x, y, cols) {
        const T = winTileSize();
        cells.forEach((cell, i) => win.cells.push(Object.assign({ x: x + (i % cols) * T, y: y + ((i / cols) | 0) * T }, cell)));
        return Math.ceil(cells.length / cols);
    },

    cellAt: function(mouseX, mouseY) {
        const T = winTileSize();
        return activeContextMenu ? null : activeWindow?.cells?.find(c => mouseX >= c.x && mouseX < c.x + T && mouseY >= c.y && mouseY < c.y + T);
    },

    drawPickupWindow: function(win) {
        const entries = pickupEntries(win.tileX, win.tileY);
        ctx.fillStyle = "#ffffff";
        ctx.font = "14px monospace";
        ctx.textAlign = "left";
        this.itemLines(win.title, entries.map(e => e.item)).forEach((text, i) => ctx.fillText(text, win.x + win.padding, win.y + win.padding + 14 + i * 20));
        this.layoutCells(win, entries, win.gridX, win.gridY, win.cols);
    },

    handleClick: function(mouseX, mouseY) {
        if (activeContextMenu) return this.handleContextMenuClick(mouseX, mouseY);
        if (!activeWindow) return false;

        const win = activeWindow;

        if (mouseX < win.x || mouseX > win.x + win.width ||
            mouseY < win.y || mouseY > win.y + win.height) {
            this.close();
            return true;
        }
        if (win.isTraitsWindow) this.toggleTrait(win, this.traitSlotAt(win, mouseX, mouseY));
        const cell = this.cellAt(mouseX, mouseY);
        if (cell && win.isPickup && !win.examineOnly) this.grab(cell);
        else if (cell) this.showExamineWindow(cell._grenadeEntity || cell.item);
        return true;
    },

    grab: function(cell) {
        _doPickupItems(getActivePlayerEntity(), [cell]);
        this.refresh();
    },

    // Closes an item list once its tile is empty.
    refresh: function() {
        if (activeWindow?.isPickup && !pickupEntries(activeWindow.tileX, activeWindow.tileY).length) this.close();
        else update();
    },

    handleMouseMove: function(mouseX, mouseY) {
        if (activeContextMenu) return this.handleContextMenuMove(mouseX, mouseY);
        if (!activeWindow) return false;
        const win = activeWindow;
        if (win.traitGrid) this.setTraitHover(win, this.traitSlotAt(win, mouseX, mouseY));
        const i = win.cells.indexOf(this.cellAt(mouseX, mouseY));
        if (i !== win.hoverCell) {
            win.hoverCell = i;
            update();
        }
        return true;
    },

    handleKeyboard: function(event) {
        if (activeContextMenu) return this.handleContextMenuKeyboard(event);
        if (!activeWindow) return false;

        const win = activeWindow;
        event.preventDefault();
        if (event.type !== 'keydown') return true;

        if (win.isTraitsWindow) {
            const d = {37: [-1, 0], 38: [0, -1], 39: [1, 0], 40: [0, 1]}[event.keyCode];
            if (d) {
                const s = win.hoveredIndex;
                const C = TRAIT_GRID_COLS, R = TRAIT_GRID_ROWS;
                this.setTraitHover(win, s < 0 ? 0 :
                    ((((s / C) | 0) + d[1] + R) % R) * C + (s % C + d[0] + C) % C);
            } else if (event.keyCode === 13) {
                this.toggleTrait(win, win.hoveredIndex);
            }
        }
        if (event.keyCode === 27) this.close();
        return true;
    },

    isOpen: function() {
        return activeWindow !== null;
    },

    openTraitsWindow: function(entity) {
        const pad = 10;
        const win = {
            isTraitsWindow: true,
            entity,
            padding: pad,
            width: TRAIT_GRID_COLS * winTileSize() + pad * 2,
            height: TRAIT_GRID_ROWS * winTileSize() + pad * 2,
            hoveredIndex: -1,
            tooltip: null
        };
        win.x = (c.width - win.width) / 2;
        win.y = (c.height - win.height) / 2;
        win.traitGrid = { x: win.x + pad, y: win.y + pad, cols: TRAIT_GRID_COLS, rows: TRAIT_GRID_ROWS, keys: null };
        this.open(win);
    },

    traitSlotAt: function(win, mouseX, mouseY) {
        const col = Math.floor((mouseX - win.traitGrid.x) / winTileSize());
        const row = Math.floor((mouseY - win.traitGrid.y) / winTileSize());
        const g = win.traitGrid;
        if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) return -1;
        return row * g.cols + col;
    },

    traitSlotOrigin: function(win, slot) {
        return {
            x: win.traitGrid.x + (slot % win.traitGrid.cols) * winTileSize(),
            y: win.traitGrid.y + ((slot / win.traitGrid.cols) | 0) * winTileSize()
        };
    },

    traitKeyAt: function(win, slot) {
        return win.traitGrid.keys ? (win.traitGrid.keys[slot] || null) : traitAtSlot(slot);
    },

    setTraitHover: function(win, slot) {
        if (win.hoveredIndex === slot) return;
        win.hoveredIndex = slot;
        const key = this.traitKeyAt(win, slot);
        if (key) {
            const o = this.traitSlotOrigin(win, slot);
            win.tooltip = this.clampContextMenu(this.anchorContextMenu(this.createContextMenu({
                options: [
                    { text: entityTraits[key].name },
                    { text: entityTraits[key].description, noHover: true }
                ]
            }), o.x, o.y, winTileSize()));
        } else {
            win.tooltip = null;
        }
        update();
    },

    toggleTrait: function(win, slot) {
        const key = this.traitKeyAt(win, slot);
        const entity = win.entity;
        if (!key || (entity.itemType && ENTITY_ONLY_TRAITS.includes(key))) return;
        if (!entity.traits) entity.traits = [];
        if (entity.traits.includes(key)) entity.traits = entity.traits.filter(t => t !== key);
        else if (!helper.hasTrait(entity, key)) entity.traits.push(key);
        else return;
        console.log((entity.name || getItemLabel(entity)) + " traits updated: " + (entity.traits.join(", ") || "none"));
        update();
    },

    drawTraitsWindow: function(win) {
        win.linkedCells = [];
        for (let slot = 0; slot < win.traitGrid.cols * win.traitGrid.rows; slot++) {
            const o = this.traitSlotOrigin(win, slot);
            const key = this.traitKeyAt(win, slot);
            const has = (win.traitGrid.keys && win.entity.itemType) || !!helper.hasTrait(win.entity, key);
            if (key) drawTraitSprite(key, o.x, o.y, has, winTileSize());
            const src = win.cells.filter(cell => getItemDef(cell.item)?.type === "equipment" && getItemDef(cell.item).traits?.includes(key));
            const hovered = slot === win.hoveredIndex || src.includes(win.cells[win.hoverCell]);
            if (key && (src.length || traitFromItemOnly(win.entity, key)) && (hovered || !win.entity.traits?.includes(key))) drawTraitSprite('itemMarker', o.x, o.y, true, winTileSize());
			
            if (key && edit.checked && win.entity.itemType && ENTITY_ONLY_TRAITS.includes(key)) drawCross(o.x, o.y, winTileSize(), true); // Draws red X. Not for traits in examine windows
			
            if (slot === win.hoveredIndex) win.linkedCells = src;
            if (!hovered && win.isExamineWindow) continue;
            ctx.strokeStyle = hovered ? "rgba(255, 255, 0, 1)" : "rgba(255, 255, 255, 1)";
            ctx.lineWidth = hovered ? 2 : 1;
            ctx.strokeRect(o.x + 0.5, o.y + 0.5, winTileSize() - 1, winTileSize() - 1);
        }
        const link = win.linkedCells[0], first = link && win.cells.find(cell => cell.equipped === link.equipped);
        if (first) canvas.itemTitle(link.item, null, first.x - 4, first.y - 6, 0);
        if (win.tooltip) this.drawContextMenu(win.tooltip);
    },

    createContextMenu: function(config) {
        return {
            x: config.x || 0,
            y: config.y || 0,
            tileX: config.tileX,
            tileY: config.tileY,
            options: config.options || [],
            hoveredIndex: -1,
            itemHeight: 25,
            padding: 1,
            width: 190
        };
    },

    // Widens the menu to fit its text and places it above-left of the tile at (anchorX, anchorY).
    anchorContextMenu: function(menu, anchorX, anchorY, size = tileSize) {
        menu.width = Math.max(menu.width, ...menu.options.map(o => o.text.length * 9 + 20));
        menu.x = anchorX - 8 - menu.width + size / 2;
        menu.y = anchorY + size / 2 - (menu.options.length * menu.itemHeight + menu.padding * 2);
        return menu;
    },

    // Keep the menu fully visible on the canvas, the way browsers nudge a
    // right-click menu inward when it would spill past the edge.
    clampContextMenu: function(menu) {
        const height = menu.options.length * menu.itemHeight + menu.padding * 2;
        if (menu.x + menu.width > c.width)  menu.x = c.width  - menu.width;
        if (menu.y + height     > c.height) menu.y = c.height - height;
        if (menu.x < 0) menu.x = 0;
        if (menu.y < 0) menu.y = 0;
        return menu;
    },

    openContextMenu: function(menu) {
        this.clampContextMenu(menu);
        const mx = mouse_pos.canvasX || 0, my = mouse_pos.canvasY || 0, cell = this.cellAt(mx, my);
        menu.anchor = cell ? { x: cell.x, y: cell.y, size: winTileSize() } :
            { x: Math.floor(mx / tileSize) * tileSize, y: Math.floor(my / tileSize) * tileSize, size: tileSize };
        activeContextMenu = menu;
        update();
    },

    closeContextMenu: function() {
        activeContextMenu = null;
        update();
    },

    drawContextMenu: function(menu = activeContextMenu) {
        if (!menu) return;

        const g = !activeWindow && entities.find(e => e.hp > 0 && e.x === menu.tileX && e.y === menu.tileY);
        const gnade = !activeWindow && allEnemies.find(e => e.hp > 0 && e.x === menu.tileX && e.y === menu.tileY); // show outline for gnades under the clicked entity
		
        if (g && helper.hasTrait(g, 'explode')) canvas.grenadeOutline(g);
        if (gnade && helper.hasTrait(gnade, 'explode')) canvas.grenadeOutline(gnade);

        const height = menu.options.length * menu.itemHeight + menu.padding * 2;
		
		if (g && g.hp && !helper.isGrenadeEntity(g)) {
			ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
			ctx.fillRect(menu.x + (menu.width / 2), menu.y - 18, menu.width / 2, 18);
			ctx.fillStyle = "rgba(255, 255, 255, 1)";
			ctx.font = 'bold 16px serif';
			ctx.textAlign = 'left';
			ctx.fillText("HP: " + g.hp + "/" + g.maxHp, menu.x + (menu.width / 2), menu.y - 5);
		}

        ctx.fillStyle = menu === activeContextMenu ? "rgba(0, 0, 0, 0.75)" : "#000000";
        ctx.fillRect(menu.x, menu.y, menu.width, height);

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1;
        ctx.strokeRect(menu.x, menu.y, menu.width, height);

        ctx.font = "14px monospace";
        ctx.textAlign = "left";

        let isFirst = true;
        for (let i = 0; i < menu.options.length; i++) {
            const option = menu.options[i];
            const itemY = menu.y + menu.padding + i * menu.itemHeight;
            if (isFirst) {
                ctx.fillStyle = "#ffdf00";
                ctx.textAlign = "center";
                ctx.fillText(this.heading(option.text), menu.x + menu.padding + menu.width / 2, itemY + 17);
                isFirst = false;
                ctx.textAlign = "left";
            } else {
                if (i === menu.hoveredIndex && !option.disabled && !option.noHover) {
                    ctx.fillStyle = "#333333";
                    ctx.fillRect(menu.x + menu.padding, itemY, menu.width - menu.padding * 2, menu.itemHeight);
                }
                ctx.fillStyle = option.disabled ? "#666666" : option.danger ? "#ff4444" : "#ffffff";
                ctx.fillText(option.text, menu.x + menu.padding + 5, itemY + 17);
            }
        }
    },

    handleContextMenuMove: function(mouseX, mouseY) {
        if (!activeContextMenu) return false;

        const menu = activeContextMenu;
        const height = menu.options.length * menu.itemHeight + menu.padding * 2;

        const inMenu = mouseX >= menu.x && mouseX <= menu.x + menu.width &&
                       mouseY >= menu.y && mouseY <= menu.y + height;
        const a = menu.anchor;
        const inTile = mouseX >= a.x && mouseX < a.x + a.size && mouseY >= a.y && mouseY < a.y + a.size;

        if (!inMenu && !inTile) { this.closeContextMenu(); return true; }

        if (!inMenu) { menu.hoveredIndex = -1; update(); return true; }

        menu.hoveredIndex = -1;
        for (let i = 0; i < menu.options.length; i++) {
            const itemY = menu.y + menu.padding + i * menu.itemHeight;
            if (mouseY >= itemY && mouseY <= itemY + menu.itemHeight) {
                menu.hoveredIndex = i;
                update();
                break;
            }
        }

        return true;
    },

    handleContextMenuClick: function(mouseX, mouseY) {
        if (!activeContextMenu) return false;

        const menu = activeContextMenu;
        const height = menu.options.length * menu.itemHeight + menu.padding * 2;

        if (mouseX >= menu.x && mouseX <= menu.x + menu.width &&
            mouseY >= menu.y && mouseY <= menu.y + height) {
            for (let i = 0; i < menu.options.length; i++) {
                const itemY = menu.y + menu.padding + i * menu.itemHeight;
                if (mouseY >= itemY && mouseY <= itemY + menu.itemHeight) {
                    const option = menu.options[i];
                    this.closeContextMenu();
                    if (option.action && !option.disabled) option.action();
                    return true;
                }
            }
        }

        this.closeContextMenu();
        return true;
    },

    handleContextMenuKeyboard: function(event) {
        if (!activeContextMenu) return false;

        const menu = activeContextMenu;
        const pressedKey = event.key ? event.key.toLowerCase() : null;
        if (event.type !== 'keydown') return true;

        const dir = {38: -1, 40: 1}[event.keyCode];
        const usable = menu.options.filter(o => o.action && !o.disabled);
        if (dir && usable.length) {
            event.preventDefault();
            const i = usable.indexOf(menu.options[menu.hoveredIndex]);
            menu.hoveredIndex = menu.options.indexOf(usable[i < 0 && dir < 0 ? usable.length - 1 : (i + dir + usable.length) % usable.length]);
            update();
            return true;
        }
        const picked = event.keyCode === 13 && usable.find(o => o === menu.options[menu.hoveredIndex]);

        if (pressedKey) {
            for (let option of menu.options) {
                if (option === picked || (option.key && !option.disabled && option.key.toLowerCase() === pressedKey)) {
                    event.preventDefault();
                    this.closeContextMenu();
                    if (option.action) option.action();
                    return true;
                }
            }
        }

        if (event.key && event.keyCode != 191 && event.keyCode != 32) {
            event.preventDefault();
            this.closeContextMenu();
            return true;
        }

        event.preventDefault();
        return true;
    },

    // Draws an item sprite from items.png into the examine window header area.
    // Falls back to a coloured box if the spritesheet isn't loaded yet.
    _drawItemSprite: function(itemType, destX, destY, destSize) {
        if (!drawSprite('items', ITEM_SPRITE_MAP[itemType], destX, destY, destSize)) {
            // Fallback coloured box
            const itemDef = itemTypes[itemType];
            ctx.fillStyle = itemDef?.type === "equipment" ? "rgba(255,165,0,0.8)" : "rgba(255,255,255,0.8)";
            ctx.fillRect(destX, destY, destSize, destSize);
        }
    },

    drawExamineWindow: function(win) {
        const entity = win.entity;
        const T = winTileSize();
        const spriteSize = T * 2;
        const LINE_HEIGHT = 20;
        const HEADER_HEIGHT = spriteSize + 80;
        const FOOTER_HEIGHT = 30;
        const cols = Math.floor((win.width - (win.padding + 10) * 2) / T);
        const gridHeight = win.traitGrid ? win.traitGrid.rows * T : 0;
        win.height = HEADER_HEIGHT + gridHeight + FOOTER_HEIGHT +
            win.items.reduce((h, line) => h + LINE_HEIGHT + (line.grid ? Math.ceil(line.grid.length / cols) * T + 6 + INV_NAME_BUFFER : 0), 0);
        win.y = (c.height - win.height) / 2;

        ctx.fillStyle = "#000000";
        ctx.fillRect(win.x, win.y, win.width, win.height);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.strokeRect(win.x, win.y, win.width, win.height);

        const spriteY = win.y + 10;
        const spriteX = win.x + (win.width / 2) - (spriteSize / 2);
        let title;

        if (entity.name) {
            // Show the live grenade sprite for any grenade entity (active or not);
            // the countdown UI is gated separately on the 'active' trait.
            if (helper.hasTrait(entity, 'explode') && entity.turnsRemaining) {
                this._drawItemSprite('grenadeLive', spriteX, spriteY, spriteSize);
            } else {
                drawSprite('entities', ENTITY_SPRITE_MAP[entitySpriteId(entity)], spriteX, spriteY, spriteSize);
                canvas.drawStatusSprites(entity, spriteX, spriteY, spriteSize);
            }
            title = entity.name;
        } else if (entity.type) {
            drawWall(entity, spriteX, spriteY, spriteSize);
            title = entity.graveName || entity.type;
        } else {
            this._drawItemSprite(entity.isLive ? 'grenadeLive' : entity.itemType, spriteX, spriteY, spriteSize);
            title = getItemLabel(entity);
        }

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 16px monospace";
        ctx.textAlign = "center";
        ctx.fillText(this.heading(title), spriteX + spriteSize / 2, spriteY + spriteSize + 20);
        ctx.font = "14px monospace";
        ctx.fillText("(X: " + entity.x + ", Y: " + entity.y + ")", spriteX + spriteSize / 2, spriteY + spriteSize + 35);

        const textX = win.x + win.padding + 10;
        let y = win.y + HEADER_HEIGHT;
        ctx.textAlign = "left";
        win.items.forEach(line => {
            if (line.danger) ctx.fillStyle = "#ff4444";
            ctx.fillText(line.text, textX, y);
            ctx.fillStyle = "#ffffff";
            y += LINE_HEIGHT;
            if (line.grid) {
                const gridY = y - 14 + INV_NAME_BUFFER;
                canvas.itemTitle(line.grid[win.hoverCell - win.cells.length]?.item, null, textX - 4, gridY - 6, 0);
                ctx.font = "14px monospace";
                y += this.layoutCells(win, line.grid, textX, gridY, cols) * T + 6 + INV_NAME_BUFFER;
            }
        });

        if (win.traitGrid) {
            win.traitGrid.x = textX;
            win.traitGrid.y = y;
            this.drawTraitsWindow(win);
        }
    },

    showExamineWindow: function(entity) {
        const stats = [];
        const push = (...lines) => lines.forEach(text => stats.push(typeof text === "string" ? { text } : text));
        const breaks = "Destroyed by explosions, Breach or Destroy.";
        const grenadeStats = (dmg, radius, turns, live) => ({ danger: live, text: "Damage: " + dmg + ", Radius: " + radius + (live ? ", Detonates in: " : ", Fuse: ") + turns + " turns" });
        let traitKeys = Object.keys(TRAIT_SPRITE_MAP).filter(k => helper.hasTrait(entity, k));

        if (entity.type && !entity.name) {
            traitKeys = null;
            switch (entity.type) {
                case "wall":
                    push("A solid wall, blocks sight & attacks.", "");
                    if (!entity.permanent) push(breaks);
                    break;
                case "glass":
                    push("Clear glass, can be seen & attacked through.", "");
                    if (!entity.permanent) push("Becomes damaged, then breaks.");
                    break;
                case "water":
                    push("Waist high water, difficult to move through.", "", { danger: true, text: "Movement range -50%" });
                    break;
                case "pit":
                    push("A deep pit in the ground, cannot be walked over.", "", { danger: true, text: "Items dropped into pits disappear!" });
                    break;
                case "fire":
                    push("Blazing flames, walk carefully!", "",
                        { danger: true, text: 'Moving through fire inflicts "Fire" status effect.' },
                        { danger: true, text: "Entities on fire take " + fireDamage + "DMG at end of turn." });
                    if (!entity.permanent) push("", "1 in 15 chance tile despawns at end of turn.", '1 in 3 chance to remove "Fire" status effect.');
                    break;
                case "door":
                    push("A wooden door. It is " + (entity.open ? "open." : "closed."), "", "Blocks sight & attacks when closed.");
                    if (!entity.permanent) push("Becomes damaged, then breaks.");
                    break;
                case "grave":
                    push("The gravestone of a fallen player...", "");
                    if (!entity.permanent) push(breaks);
                    break;
                case "shield":
                    push("An entity's shield, blocks sight & attacks.", "", breaks);
                    break;
            }
            if (entity.damaged) push({ danger: true, text: "It is damaged." });
            if (entity.permanent) push({ danger: true, text: "It is permanent and cannot be destroyed." });
            if (entity.locked) push({ danger: true, text: "It is locked." });
        } else if (entity.itemType) {
            const def = getItemDef(entity);
            const fx = (hit, fmt) => (def.effects || []).filter(e => e.stat.startsWith('hit_') === hit)
                .map(e => (e.value <= 0 ? '' : '+') + e.value + fmt(e)).join(', ');
            const use = { grenade: grenadeStats(def.damage, def.damageRadius, def.isLive ? def.turnsRemaining : def.fuse, def.isLive),
                heal: "Heals: " + def.value + " HP", speed: "Movement: +" + def.value,
                key: "Use to unlock or lock a door, once per key." }[def.effect];
            push(...[
                def.type === "equipment" && fx(false, e => ' ' + e.stat.replace('_', ' ')),
                def.type === "equipment" && fx(true, e => '% Hit(' + e.stat.replace('hit_', '') + ')'),
                def.type === "consumable" && use,
                def.maxAmmo === Infinity && "Infinite ammo, does not reload.",
                def.areaRadius && "Radius: " + def.areaRadius,
                def.burst > 1 && "Burst Fire: " + def.burst,
                def.slot === "weapon" && "Attack type: " + (def.aimStyle === "default" ? "standard" : def.aimStyle)
            ].filter(Boolean));
            traitKeys = def.traits?.length ? Object.keys(TRAIT_SPRITE_MAP).filter(k => def.traits.includes(k)) : null;
        } else if (helper.hasTrait(entity, "explode") && entity.turnsRemaining) {
            push(grenadeStats(entity._damage, entity._radius, entity.turnsRemaining, helper.hasTrait(entity, 'active')));
        } else {
            const damage = getEntityStat(entity, "damage");
            const armor = getEntityStat(entity, "armor");
            const stub = i => ({ item: Object.assign({}, i, { x: entity.x, y: entity.y }), equipped: isItemEquipped(entity, i) });
            const equipped = ['weapon', 'armor', 'accessory'].map(slot => entity.equipment?.[slot]).filter(Boolean);
            const carried = (entity.inventory || []).filter(i => i && !isItemEquipped(entity, i));
            traitKeys.push(...new Set(carried.flatMap(i => getItemDef(i)?.type === "equipment" && getItemDef(i).traits || [])
                .filter(k => TRAIT_SPRITE_MAP[k] && !traitKeys.includes(k))));
            push("HP: " + entity.hp + (entity.maxHp ? "/" + entity.maxHp : ""),
                "Movement: " + entity.range,
                "Attack Range: " + (getItemDef(entity.equipment?.weapon)?.aimStyle === "melee" ? 1 : entity.attack_range),
                "Throw Range: " + entity.throw_range,
                "Hit Chance: " + getEntityStat(entity, 'hit_near') + "-" + getEntityStat(entity, 'hit_far') + "%");
            if (damage) push("Damage: +" + damage);
            if (armor) push("Armor: " + armor);
            if (equipped.length) push("", { text: "EQUIPMENT:", grid: equipped.map(stub) });
            if (carried.length) push("", { text: "INVENTORY:", grid: carried.map(stub) });
        }
        if (traitKeys?.length) push("", "TRAITS:");

        const win = { isExamineWindow: true, entity, items: stats, padding: 10, hoveredIndex: -1, width: 450 };
        win.x = (c.width - win.width) / 2;
        if (traitKeys?.length) win.traitGrid = { x: 0, y: 0, cols: traitKeys.length, rows: 1, keys: traitKeys };
        this.open(win);
    }
};