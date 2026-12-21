import { system, world, EquipmentSlot, ItemStack } from "@minecraft/server";

const TARGET_TYPES = ["minecraft:zombie", "minecraft:husk", "minecraft:zombie_villager"];
const zombieStates = new Map();

const HAZARDS = [
    "minecraft:lava", "minecraft:flowing_lava", "minecraft:fire", "minecraft:soul_fire", 
    "minecraft:magma_block", "minecraft:sweet_berry_bush", "minecraft:wither_rose", "minecraft:powder_snow"
];

function getTool(typeId) {
    if (typeId.includes("log") || typeId.includes("planks") || typeId.includes("wood") || typeId.includes("fence") || typeId.includes("door") || typeId.includes("sign") || typeId.includes("chest")) return "minecraft:iron_axe";
    if (typeId.includes("dirt") || typeId.includes("sand") || typeId.includes("gravel") || typeId.includes("grass") || typeId.includes("clay") || typeId.includes("mud") || typeId.includes("podzol") || typeId.includes("mycelium")) return "minecraft:iron_shovel";
    if (typeId.includes("stone") || typeId.includes("ore") || typeId.includes("deepslate") || typeId.includes("tuff") || typeId.includes("andesite") || typeId.includes("diorite") || typeId.includes("granite") || typeId.includes("brick") || typeId.includes("obsidian") || typeId.includes("cobblestone") || typeId.includes("basalt") || typeId.includes("blackstone") || typeId.includes("netherrack") || typeId.includes("end_stone") || typeId.includes("terracotta") || typeId.includes("concrete")) return "minecraft:iron_pickaxe";
    return "air";
}

function getMiningTime(typeId) {
    if (typeId.includes("obsidian")) return 40;
    if (typeId.includes("stone") || typeId.includes("deepslate") || typeId.includes("cobblestone") || typeId.includes("basalt") || typeId.includes("blackstone") || typeId.includes("end_stone")) return 6;
    if (typeId.includes("dirt") || typeId.includes("sand") || typeId.includes("gravel") || typeId.includes("grass") || typeId.includes("mud")) return 2;
    if (typeId.includes("wood") || typeId.includes("log") || typeId.includes("planks")) return 4;
    return 4;
}

function setHeldItem(entity, itemName) {
    try {
        const equippable = entity.getComponent("equippable");
        if (equippable) {
            if (itemName === "air") {
                equippable.setEquipment(EquipmentSlot.Mainhand, undefined);
            } else {
                equippable.setEquipment(EquipmentSlot.Mainhand, new ItemStack(itemName, 1));
            }
        } else {
            entity.runCommandAsync(`replaceitem entity @s slot.weapon.mainhand 0 ${itemName}`);
        }
    } catch (e) {}
}

function lookAt(entity, targetLoc) {
    const dx = targetLoc.x - entity.location.x;
    const dy = targetLoc.y - (entity.location.y + 1.62);
    const dz = targetLoc.z - entity.location.z;
    const distXZ = Math.sqrt(dx * dx + dz * dz);
    const yaw = (Math.atan2(dz, dx) * 180) / Math.PI - 90;
    const pitch = (Math.atan2(dy, distXZ) * -180) / Math.PI;
    entity.teleport(entity.location, { rotation: { x: pitch, y: yaw } });
}

function tryOpenDoor(block, dimension) {
    const type = block.typeId;
    if (type.includes("door") || type.includes("trapdoor") || type.includes("fence_gate")) {
        try {
            const perm = block.permutation;
            if (perm.getState("open_bit") === false) {
                block.setPermutation(perm.withState("open_bit", true));
                dimension.runCommandAsync(`playsound random.door_open @a[x=${block.x},y=${block.y},z=${block.z},r=10] ${block.x} ${block.y} ${block.z}`);
                return true;
            } else if (perm.getState("open_bit") === true) {
                return true; 
            }
        } catch(e) {}
    }
    return false;
}

function startMining(data, block) {
    data.state = "MINING";
    data.mineTarget = { x: block.x, y: block.y, z: block.z };
    data.mineProgress = 0;
    data.toolToUse = getTool(block.typeId);
    data.maxProgress = getMiningTime(block.typeId);
}

system.runInterval(() => {
    const allPlayers = world.getPlayers();
    const validPlayers = allPlayers.filter(p => p.matches({ gameMode: "survival" }) || p.matches({ gameMode: "adventure" }));
    const processedZombies = new Set();
// Made by Booga_booga
    for (const player of allPlayers) {
        const dimension = player.dimension;
        const entities = dimension.getEntities({ location: player.location, maxDistance: 80 });

        for (const entity of entities) {
            if (!TARGET_TYPES.includes(entity.typeId)) continue;
            if (processedZombies.has(entity.id)) continue;
            processedZombies.add(entity.id);

            let data = zombieStates.get(entity.id);
            if (!data) {
                data = { 
                    state: "CHASING", 
                    lastPos: entity.location, 
                    stuckTicks: 0, 
                    currentItem: "air", 
                    sunAvoidance: true, 
                    dodgeCooldown: 0,
                    equipCooldown: 0,
                    strafeCooldown: 0
                };
                zombieStates.set(entity.id, data);
            }

            let closestPlayer = null;
            let minDistance = 80;
            for (const p of validPlayers) {
                if (p.dimension.id !== entity.dimension.id) continue;
                const dx = p.location.x - entity.location.x;
                const dy = p.location.y - entity.location.y;
                const dz = p.location.z - entity.location.z;
                const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
                if (dist < minDistance) {
                    minDistance = dist;
                    closestPlayer = p;
                }
            }

            if (closestPlayer && data.sunAvoidance) {
                try { entity.triggerEvent("smart_zombie:remove_sun_avoidance"); } catch(e){}
                data.sunAvoidance = false;
            } else if (!closestPlayer && !data.sunAvoidance) {
                try { entity.triggerEvent("smart_zombie:add_sun_avoidance"); } catch(e){}
                data.sunAvoidance = true;
            }

            if (!closestPlayer) {
                if (data.currentItem !== "air") {
                    setHeldItem(entity, "air");
                    data.currentItem = "air";
                }
                continue;
            }

            const ex = entity.location.x;
            const ey = entity.location.y;
            const ez = entity.location.z;
            const velocity = entity.getVelocity();
            const isFalling = velocity.y < -0.1;

            if (data.dodgeCooldown > 0) data.dodgeCooldown -= 2;
            if (data.dodgeCooldown <= 0 && !isFalling) {
                const projectiles = dimension.getEntities({ location: entity.location, maxDistance: 8, families: ["projectile"] });
                for (const proj of projectiles) {
                    const pVel = proj.getVelocity();
                    const speed = Math.sqrt(pVel.x**2 + pVel.y**2 + pVel.z**2);
                    if (speed > 0.5) {
                        const toZomX = ex - proj.location.x;
                        const toZomZ = ez - proj.location.z;
                        const dot = (pVel.x * toZomX + pVel.z * toZomZ) / speed;
                        if (dot > 0) {
                            const perpX = -pVel.z / speed;
                            const perpZ = pVel.x / speed;
                            const dodgeDir = Math.random() > 0.5 ? 1 : -1;
                            try {
                                entity.applyImpulse({ x: perpX * dodgeDir * 0.6, y: 0.2, z: perpZ * dodgeDir * 0.6 });
                                data.dodgeCooldown = 30;
                                break;
                            } catch(e){}
                        }
                    }
                }
            }

            const px = closestPlayer.location.x;
            const py = closestPlayer.location.y;
            const pz = closestPlayer.location.z;
            const dx = px - ex;
            const dy = py - ey;
            const dz = pz - ez;
            const distXZ = Math.sqrt(dx * dx + dz * dz);
// Made by Booga_booga
            if (data.strafeCooldown > 0) data.strafeCooldown -= 2;
            if (data.strafeCooldown <= 0 && distXZ < 5 && distXZ > 1 && !isFalling) {
                const viewVec = closestPlayer.getViewDirection();
                const dot = (viewVec.x * dx + viewVec.z * dz) / distXZ;
                if (dot > 0.8) { 
                    const perpX = -dz / distXZ;
                    const perpZ = dx / distXZ;
                    const strafeDir = Math.random() > 0.5 ? 1 : -1;
                    try {
                        entity.applyImpulse({ x: perpX * strafeDir * 0.4, y: 0, z: perpZ * strafeDir * 0.4 });
                        data.strafeCooldown = 20;
                    } catch(e){}
                }
            }

            const dxMove = ex - data.lastPos.x;
            const dyMove = ey - data.lastPos.y;
            const dzMove = ez - data.lastPos.z;
            const distMoved = Math.sqrt(dxMove*dxMove + dzMove*dzMove);

            let moveTowardsPlayer = 0;
            if (distXZ > 0) {
                moveTowardsPlayer = (dxMove * (dx / distXZ)) + (dzMove * (dz / distXZ));
            }
            
            if (moveTowardsPlayer < 0.05 && dyMove < 0.1 && !isFalling) {
                data.stuckTicks += 2;
            } else {
                data.stuckTicks = 0;
            }
            data.lastPos = entity.location;

            if (data.state === "CHASING") {
                if (data.currentItem !== "air") {
                    if (data.stuckTicks === 0 && distMoved > 0.15 && dy < 1.5 && dy > -1.5 && distXZ > 3) {
                        data.equipCooldown += 2;
                        if (data.equipCooldown > 40) {
                            setHeldItem(entity, "air");
                            data.currentItem = "air";
                            data.equipCooldown = 0;
                        }
                    } else {
                        data.equipCooldown = 0;
                    }
                }

                const blockAtBody = dimension.getBlock({ x: Math.floor(ex), y: Math.floor(ey), z: Math.floor(ez) });
                const blockAtHead = dimension.getBlock({ x: Math.floor(ex), y: Math.floor(ey + 1), z: Math.floor(ez) });
                const inWater = blockAtBody && blockAtBody.typeId.includes("water");

                if (blockAtBody && blockAtBody.typeId === "minecraft:web") {
                    startMining(data, blockAtBody);
                    continue;
                }
                if (blockAtHead && blockAtHead.typeId === "minecraft:web") {
                    startMining(data, blockAtHead);
                    continue;
                }

                const nearbyZombies = dimension.getEntities({ location: entity.location, maxDistance: 3 });
                if (data.stuckTicks === 0 && !isFalling) {
                    let repX = 0;
                    let repZ = 0;
                    let count = 0;
                    for (const other of nearbyZombies) {
                        if (other.id !== entity.id && TARGET_TYPES.includes(other.typeId)) {
                            const ox = other.location.x;
                            const oz = other.location.z;
                            const dist = Math.sqrt((ex - ox)**2 + (ez - oz)**2);
                            if (dist < 2.0 && dist > 0) {
                                repX += (ex - ox) / dist;
                                repZ += (ez - oz) / dist;
                                count++;
                            }
                        }
                    }
                    if (count > 0) {
                        try { entity.applyImpulse({ x: (repX/count) * 0.15, y: 0, z: (repZ/count) * 0.15 }); } catch(e){}
                    }
                }

                if (dy < -3 && distXZ < 2.5 && isFalling) {
                    let safeToFall = false;
                    for (let yOff = 1; yOff <= 80; yOff++) {
                        const checkY = Math.floor(ey) - yOff;
                        if (checkY < -64) break;
                        const b = dimension.getBlock({ x: Math.floor(ex), y: checkY, z: Math.floor(ez) });
                        if (b && !b.isAir) {
                            if (b.typeId.includes("water") || b.typeId.includes("web") || b.typeId.includes("hay_block") || b.typeId.includes("slime") || b.typeId.includes("honey")) {
                                safeToFall = true;
                            }
                            break;
                        }
                    }
                    
                    if (safeToFall) {
                        const dirX = dx / distXZ || 0;
                        const dirZ = dz / distXZ || 0;
                        try { entity.applyImpulse({ x: dirX * 0.15, y: 0, z: dirZ * 0.15 }); } catch(e){}
                        data.stuckTicks = 0;
                        continue;
                    }
                }

                // Digging Down Fix (Now triggers if stuck on a tower)
                if ((distXZ < 4.0 || data.stuckTicks > 4) && dy < -2.0 && !isFalling) {
                    const blockBelow = dimension.getBlock({ x: Math.floor(ex), y: Math.floor(ey) - 0.1, z: Math.floor(ez) });
                    if (blockBelow && !blockBelow.isAir && !blockBelow.isLiquid && blockBelow.typeId !== "minecraft:bedrock") {
                        const blockBelow2 = dimension.getBlock({ x: Math.floor(ex), y: Math.floor(ey) - 1.1, z: Math.floor(ez) });
                        if (blockBelow2 && !HAZARDS.includes(blockBelow2.typeId)) {
                            entity.teleport({ x: Math.floor(ex) + 0.5, y: ey, z: Math.floor(ez) + 0.5 }, { keepVelocity: false });
                            startMining(data, blockBelow);
                            continue;
                        }
                    }
                }

                const blockBelowFeet = dimension.getBlock({ x: Math.floor(ex), y: Math.floor(ey) - 0.1, z: Math.floor(ez) });
                const isOnGround = blockBelowFeet && !blockBelowFeet.isAir && !blockBelowFeet.isLiquid;

                if (distXZ < 3.0 && dy > 2.0 && !isFalling && (isOnGround || inWater)) {
                    let someoneTowering = false;
                    for (const other of nearbyZombies) {
                        if (other.id !== entity.id) {
                            const oData = zombieStates.get(other.id);
                            if (oData && oData.state === "TOWERING") {
                                const oDist = Math.sqrt((ex - other.location.x)**2 + (ez - other.location.z)**2);
                                if (oDist < 2.0) {
                                    someoneTowering = true;
                                    break;
                                }
                            }
                        }
                    }

                    if (!someoneTowering) {
                        const currentX = Math.floor(ex);
                        const currentY = Math.floor(ey);
                        const currentZ = Math.floor(ez);
                        
                        const blockAboveHead = dimension.getBlock({ x: currentX, y: currentY + 2, z: currentZ });
                        if (blockAboveHead && !blockAboveHead.isAir && !blockAboveHead.isLiquid && blockAboveHead.typeId !== "minecraft:bedrock") {
                            startMining(data, blockAboveHead);
                        } else {
                            data.state = "TOWERING";
                            data.actionTimer = 8; 
                        }
                        continue;
                    } else {
                        try { entity.applyImpulse({ x: (Math.random() - 0.5) * 0.3, y: 0, z: (Math.random() - 0.5) * 0.3 }); } catch(e){}
                    }
                }

                if (data.stuckTicks > 4 && !isFalling) {
                    const currentX = Math.floor(ex);
                    const currentY = Math.floor(ey);
                    const currentZ = Math.floor(ez);
                    
                    if (blockAtBody && !blockAtBody.isAir && !blockAtBody.isLiquid && blockAtBody.typeId !== "minecraft:bedrock") {
                        if (!tryOpenDoor(blockAtBody, dimension)) startMining(data, blockAtBody);
                        continue;
                    }
                    if (blockAtHead && !blockAtHead.isAir && !blockAtHead.isLiquid && blockAtHead.typeId !== "minecraft:bedrock") {
                        if (!tryOpenDoor(blockAtHead, dimension)) startMining(data, blockAtHead);
                        continue;
                    }

                    let dirX = 0;
                    let dirZ = 0;
                    if (distXZ > 0) {
                        dirX = dx / distXZ;
                        dirZ = dz / distXZ;
                    }

                    const frontX = Math.floor(ex + dirX * 1.2);
                    const frontZ = Math.floor(ez + dirZ * 1.2);

                    const blockHead = dimension.getBlock({ x: frontX, y: currentY + 1, z: frontZ });
                    const blockBody = dimension.getBlock({ x: frontX, y: currentY, z: frontZ });
                    const blockFoot = dimension.getBlock({ x: frontX, y: currentY - 1, z: frontZ });
                    const blockBelowFoot = dimension.getBlock({ x: frontX, y: currentY - 2, z: frontZ });
                    const blockAboveHead = dimension.getBlock({ x: frontX, y: currentY + 2, z: frontZ });

                    let bridgingCount = 0;
                    for (const other of nearbyZombies) {
                        if (other.id !== entity.id) {
                            const oData = zombieStates.get(other.id);
                            if (oData && oData.state === "BRIDGING") {
                                bridgingCount++;
                            }
                        }
                    }

                    if (blockBody && HAZARDS.includes(blockBody.typeId)) {
                        if (bridgingCount < 1) {
                            data.state = "BRIDGING";
                            data.targetPos = { x: frontX, y: currentY, z: frontZ };
                            data.actionTimer = 8;
                        }
                        continue;
                    }
                    if (blockFoot && HAZARDS.includes(blockFoot.typeId)) {
                        if (bridgingCount < 1) {
                            data.state = "BRIDGING";
                            data.targetPos = { x: frontX, y: currentY - 1, z: frontZ };
                            data.actionTimer = 8;
                        }
                        continue;
                    }

                    const canStepUp = blockBody && !blockBody.isAir && blockHead && blockHead.isAir && blockAboveHead && blockAboveHead.isAir;

                    if (canStepUp) {
                        entity.applyKnockback(dirX, dirZ, 0.5, 0.5);
                        data.stuckTicks = 0;
                        continue;
                    }

                    if (blockHead && tryOpenDoor(blockHead, dimension)) { data.stuckTicks = 0; continue; }
                    if (blockBody && tryOpenDoor(blockBody, dimension)) { data.stuckTicks = 0; continue; }

                    if (blockHead && !blockHead.isAir && !blockHead.isLiquid && blockHead.typeId !== "minecraft:bedrock") {
                        startMining(data, blockHead);
                        continue;
                    }
                    if (blockBody && !blockBody.isAir && !blockBody.isLiquid && blockBody.typeId !== "minecraft:bedrock") {
                        startMining(data, blockBody);
                        continue;
                    }

                    if (dy > 1.2) {
                        if (blockAboveHead && !blockAboveHead.isAir && !blockAboveHead.isLiquid && blockAboveHead.typeId !== "minecraft:bedrock") startMining(data, blockAboveHead);
                    } else if (dy < -1.2) {
                        if (blockFoot && !blockFoot.isAir && !blockFoot.isLiquid && blockFoot.typeId !== "minecraft:bedrock") startMining(data, blockFoot);
                    } else {
                        if (isOnGround && blockFoot && (blockFoot.isAir || blockFoot.isLiquid)) {
                            if (blockBelowFoot && !blockBelowFoot.isAir && !blockBelowFoot.isLiquid) {
                                // Just walk down
                            } else {
                                if (bridgingCount < 1) {
                                    data.state = "BRIDGING";
                                    data.targetPos = { x: frontX, y: currentY - 1, z: frontZ };
                                    data.actionTimer = 8; 
                                }
                            }
                        }
                    }
                }
            } else if (data.state === "MINING") {
                if (isFalling) {
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                    continue;
                }
                const block = dimension.getBlock(data.mineTarget);
                if (!block || block.isAir || block.typeId === "minecraft:bedrock") {
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                    setHeldItem(entity, "air");
                    data.currentItem = "air";
                    continue;
                }

                if (data.currentItem !== data.toolToUse) {
                    setHeldItem(entity, data.toolToUse);
                    data.currentItem = data.toolToUse;
                }
                
                lookAt(entity, data.mineTarget);
                data.mineProgress += 2;

                if (data.mineProgress % 4 === 0) {
                    entity.runCommandAsync(`playanimation @s animation.zombie.attack_bare_hand a 0.2`);
                    dimension.runCommandAsync(`playsound hit.stone @a[x=${data.mineTarget.x},y=${data.mineTarget.y},z=${data.mineTarget.z},r=10] ${data.mineTarget.x} ${data.mineTarget.y} ${data.mineTarget.z}`);
                    dimension.runCommandAsync(`particle minecraft:critical_hit_emitter ${data.mineTarget.x + 0.5} ${data.mineTarget.y + 0.5} ${data.mineTarget.z + 0.5}`);
                }

                if (data.mineProgress >= data.maxProgress) {
                    dimension.runCommandAsync(`setblock ${data.mineTarget.x} ${data.mineTarget.y} ${data.mineTarget.z} air destroy`);
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                    setHeldItem(entity, "air");
                    data.currentItem = "air";
                }
            } else if (data.state === "BRIDGING") {
                if (isFalling) {
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                    continue;
                }
                if (data.currentItem !== "cobblestone") {
                    setHeldItem(entity, "cobblestone");
                    data.currentItem = "cobblestone";
                }
                lookAt(entity, data.targetPos);
// Made by Booga_booga
                const centerX = Math.floor(ex) + 0.5;
                const centerZ = Math.floor(ez) + 0.5;
                const diffX = centerX - ex;
                const diffZ = centerZ - ez;
                try { entity.applyImpulse({ x: diffX * 0.1, y: 0, z: diffZ * 0.1 }); } catch(e){}

                data.actionTimer -= 2;
                if (data.actionTimer <= 0) {
                    const block = dimension.getBlock(data.targetPos);
                    if (block && (block.isAir || block.isLiquid || HAZARDS.includes(block.typeId))) {
                        entity.runCommandAsync(`playanimation @s animation.zombie.attack_bare_hand a 0.2`);
                        block.setType("minecraft:cobblestone");
                        dimension.runCommandAsync(`playsound use.stone @a[x=${data.targetPos.x},y=${data.targetPos.y},z=${data.targetPos.z},r=10] ${data.targetPos.x} ${data.targetPos.y} ${data.targetPos.z}`);
                    }
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                }
            } else if (data.state === "TOWERING") {
                if (isFalling) {
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                    continue;
                }
                if (data.currentItem !== "cobblestone") {
                    setHeldItem(entity, "cobblestone");
                    data.currentItem = "cobblestone";
                }
                
                const currentX = Math.floor(ex);
                const currentY = Math.floor(ey);
                const currentZ = Math.floor(ez);
                
                entity.teleport({ x: currentX + 0.5, y: ey, z: currentZ + 0.5 }, { keepVelocity: false });
                lookAt(entity, { x: ex, y: ey - 1, z: ez });

                data.actionTimer -= 2;
                if (data.actionTimer <= 0) {
                    const block = dimension.getBlock({ x: currentX, y: currentY, z: currentZ });
                    if (block) {
                        entity.runCommandAsync(`playanimation @s animation.zombie.attack_bare_hand a 0.2`);
                        block.setType("minecraft:cobblestone");
                        dimension.runCommandAsync(`playsound use.stone @a[x=${currentX},y=${currentY},z=${currentZ},r=10] ${currentX} ${currentY} ${currentZ}`);
                        entity.teleport({ x: currentX + 0.5, y: currentY + 1, z: currentZ + 0.5 }, { keepVelocity: false });
                    }
                    data.state = "CHASING";
                    data.stuckTicks = 0;
                }
            }
        }
    }
}, 2);