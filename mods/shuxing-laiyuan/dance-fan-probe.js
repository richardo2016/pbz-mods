"use strict";

// 只读探针：定位舞扇（AC_AnimMovement）的运行时数据源。
// 不写属性、不改背包、不触发游戏事件，只把候选状态写进 loader.log。

const TAG = "[舞扇探针]";
const POLL_MS = 250;
const DEBUG_LOG = false;
const ACCESSORY_ID = "AC_AnimMovement";
const RELEVANT_CHARGE_RE = /Anim|Movement|Dance|Fan|AC_/i;
const RELEVANT_TAG_RE = /Anim|Move|Attack|Combo|Dodge|Action|Shan|Fan|Charge|Deflect|Parry/i;

let gameInstance = null;
let pollTimer = null;
let lastSignature = "";
let lastLocation = null;
let started = false;

function log(message) {
    try {
        console.warn(TAG + " " + message);
    }
    catch (_) {
        // ignore
    }
}

function safeNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
}

function vectorOf(location) {
    try {
        return {
            x: safeNumber(location.X),
            y: safeNumber(location.Y),
            z: safeNumber(location.Z),
        };
    }
    catch (_) {
        return null;
    }
}

function readAccessoryState(UE, pc) {
    const result = {
        equipped: false,
        level: null,
        slots: [],
    };
    try {
        const bag = UE.SubsystemBlueprintLibrary.GetWorldSubsystem(
            pc, UE.PBZBackPackSubsystem.StaticClass());
        if (!bag) {
            return result;
        }
        try {
            result.equipped = !!bag.IsEquipAccessory(ACCESSORY_ID);
        }
        catch (_) {
            // ignore
        }
        for (let index = 0; index < 8; index++) {
            try {
                const id = bag.GetAccessoryID(index);
                if (id) {
                    result.slots.push(index + ":" + id);
                }
            }
            catch (_) {
                // ignore
            }
        }
        try {
            const infos = bag.GetAccessoryInfos();
            const info = infos && typeof infos.Get === "function"
                ? infos.Get(ACCESSORY_ID)
                : null;
            if (info) {
                result.level = safeNumber(info.CurrentLevel);
            }
        }
        catch (_) {
            // ignore
        }
    }
    catch (_) {
        // ignore
    }
    return result;
}

function readChargeRows(UE, pc) {
    const rows = [];
    try {
        const subsystem = UE.SubsystemBlueprintLibrary.GetWorldSubsystem(
            pc, UE.UIChargeSubsystem.StaticClass());
        if (!subsystem || typeof subsystem.GetChargeObjects !== "function") {
            return rows;
        }
        const objects = subsystem.GetChargeObjects();
        const count = objects && typeof objects.Num === "function"
            ? Number(objects.Num())
            : 0;
        for (let index = 0; index < count; index++) {
            const object = objects.Get(index);
            if (!object) {
                continue;
            }
            let row = "";
            let value = 0;
            let max = 0;
            let percentage = 0;
            try {
                row = String(object.GetTableRow());
            }
            catch (_) {
                row = "";
            }
            try {
                value = safeNumber(object.GetValue());
            }
            catch (_) {
                value = 0;
            }
            try {
                max = safeNumber(object.GetMax());
            }
            catch (_) {
                max = 0;
            }
            try {
                percentage = safeNumber(object.GetPercentage());
            }
            catch (_) {
                percentage = 0;
            }
            rows.push({ row, value, max, percentage });
        }
    }
    catch (_) {
        // ignore
    }
    return rows;
}

function readAbilityFields(UE, ability, source, level, activeCount) {
    const result = {
        source,
        class: "",
        level,
        activeCount,
        totalDistance: 0,
        maxAmplification: 0,
        distanceDamageMultiplier: 0,
        distanceRaw: undefined,
        distanceRawType: "undefined",
        attackTags: [],
    };
    try {
        result.class = String(ability.GetClass().GetName());
    }
    catch (_) {
        result.class = "";
    }
    try {
        result.distanceRaw = ability["Total Distance"];
        result.distanceRawType = typeof result.distanceRaw;
        result.totalDistance = safeNumber(result.distanceRaw);
    }
    catch (_) {
        // ignore
    }
    try {
        result.maxAmplification = safeNumber(ability["Max Amplification"]);
    }
    catch (_) {
        // ignore
    }
    try {
        result.distanceDamageMultiplier = safeNumber(
            ability["Distance Damage Multiplier"]);
    }
    catch (_) {
        // ignore
    }
    try {
        const container = ability["Attack Tags"];
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.BlueprintGameplayTagLibrary.BreakGameplayTagContainer(container, ref);
        const array = puerts.$unref(ref);
        const tagCount = array && typeof array.Num === "function"
            ? Number(array.Num())
            : 0;
        for (let tagIndex = 0; tagIndex < tagCount; tagIndex++) {
            result.attackTags.push(String(
                UE.BlueprintGameplayTagLibrary.GetTagName(array.Get(tagIndex))));
        }
    }
    catch (_) {
        // ignore
    }
    return result;
}

function pushAbilityInstances(out, UE, abilities, source, level, activeCount) {
    if (!abilities || typeof abilities.Num !== "function") {
        return;
    }
    const count = Number(abilities.Num());
    for (let index = 0; index < count; index++) {
        const ability = abilities.Get(index);
        if (ability) {
            out.push(readAbilityFields(UE, ability, source + "[" + index + "]",
                level, activeCount));
        }
    }
}

function readDanceFanAbility(UE, player) {
    try {
        const asc = UE.AbilitySystemBlueprintLibrary.GetAbilitySystemComponent(player);
        const items = asc
            && asc.ActivatableAbilities
            && asc.ActivatableAbilities.Items;
        const count = items && typeof items.Num === "function"
            ? Number(items.Num())
            : 0;
        const candidates = [];
        try {
            pushAbilityInstances(candidates, UE, asc.AllReplicatedInstancedAbilities,
                "allReplicated", 0, 0);
        }
        catch (_) {
            // ignore
        }
        for (let index = 0; index < count; index++) {
            const spec = items.Get(index);
            if (!spec) {
                continue;
            }
            const level = safeNumber(spec.Level);
            const activeCount = safeNumber(spec.ActiveCount);
            if (spec.Ability) {
                candidates.push(readAbilityFields(
                    UE, spec.Ability, "spec.Ability", level, activeCount));
            }
            pushAbilityInstances(candidates, UE, spec.NonReplicatedInstances,
                "nonReplicated", level, activeCount);
            pushAbilityInstances(candidates, UE, spec.ReplicatedInstances,
                "replicated", level, activeCount);
        }
        const matching = candidates.filter((item) =>
            /AnimMovement/i.test(item.class));
        if (!matching.length) {
            return null;
        }
        return matching.find((item) =>
            item.source !== "spec.Ability" && item.totalDistance > 0)
            || matching.find((item) => item.source !== "spec.Ability")
            || matching.find((item) => item.totalDistance > 0)
            || matching[0];
    }
    catch (_) {
        // ignore
    }
    return null;
}

function readRelevantTags(UE, player) {
    const tags = [];
    try {
        const iface = UE.BlueprintGameplayTagLibrary
            .Conv_ObjectToGameplayTagAssetInterface(player);
        if (!iface) {
            return tags;
        }
        const container = UE.BlueprintGameplayTagLibrary.GetOwnedGameplayTags(iface);
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.BlueprintGameplayTagLibrary.BreakGameplayTagContainer(container, ref);
        const array = puerts.$unref(ref);
        const count = array && typeof array.Num === "function"
            ? Number(array.Num())
            : 0;
        for (let index = 0; index < count; index++) {
            const name = String(UE.BlueprintGameplayTagLibrary.GetTagName(array.Get(index)));
            if (RELEVANT_TAG_RE.test(name)) {
                tags.push(name);
            }
        }
    }
    catch (_) {
        // ignore
    }
    return tags;
}

function formatCharge(row) {
    return row.row + "=" + row.value + "/" + row.max
        + " pct=" + row.percentage;
}

function tick() {
    try {
        const UE = require("ue");
        if (!gameInstance) {
            gameInstance = require("puerts").argv.getByName("GameInstance");
        }
        if (!gameInstance) {
            return;
        }
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (!pc || !player) {
            return;
        }
        const accessory = readAccessoryState(UE, pc);
        const charges = readChargeRows(UE, pc);
        const danceFan = readDanceFanAbility(UE, player);
        const tags = readRelevantTags(UE, player);
        let location = null;
        try {
            const root = player.K2_GetRootComponent();
            if (root && typeof root.K2_GetComponentLocation === "function") {
                location = vectorOf(root.K2_GetComponentLocation());
            }
        }
        catch (_) {
            location = null;
        }
        let speed = 0;
        if (location && lastLocation) {
            const dx = location.x - lastLocation.x;
            const dy = location.y - lastLocation.y;
            const dz = location.z - lastLocation.z;
            speed = Math.sqrt(dx * dx + dy * dy + dz * dz) / (POLL_MS / 1000);
        }
        lastLocation = location;

        const relevantCharges = charges.filter((row) =>
            RELEVANT_CHARGE_RE.test(row.row) || row.value !== 0);
        const signature = JSON.stringify({
            equipped: accessory.equipped,
            level: accessory.level,
            slots: accessory.slots,
            charges: relevantCharges,
            danceFan,
            tags,
            speed: Math.round(speed / 10) * 10,
        });
        if (signature === lastSignature) {
            return;
        }
        lastSignature = signature;

        log("equipped=" + accessory.equipped
            + " level=" + (accessory.level === null ? "?" : accessory.level)
            + " slot=" + (accessory.slots.length ? accessory.slots.join(",") : "none"));
        if (danceFan) {
            log("ga=" + danceFan.class
                + " src=" + danceFan.source
                + " lv=" + danceFan.level
                + " active=" + danceFan.activeCount
                + " distance=" + danceFan.totalDistance
                + " raw=" + String(danceFan.distanceRaw)
                + "(" + danceFan.distanceRawType + ")"
                + " maxAmp=" + danceFan.maxAmplification
                + " mult=" + danceFan.distanceDamageMultiplier
                + " attackTags=" + (danceFan.attackTags.join(",") || "none"));
        }
        else {
            log("ga=none");
        }
        if (relevantCharges.length) {
            log("charges=" + relevantCharges.map(formatCharge).join(" | "));
        }
        else if (charges.length) {
            log("charges(other)=" + charges.slice(0, 8).map(formatCharge).join(" | "));
        }
        else {
            log("charges=none");
        }
        if (tags.length) {
            log("tags=" + tags.join(","));
        }
        if (location) {
            log("speed=" + speed.toFixed(1)
                + " loc=" + location.x.toFixed(1)
                + "," + location.y.toFixed(1)
                + "," + location.z.toFixed(1));
        }
    }
    catch (error) {
        log("tick failed: " + error);
    }
}

function start(instance) {
    if (started) {
        return;
    }
    started = true;
    gameInstance = instance;
    lastSignature = "";
    lastLocation = null;
    log("started; accessory=" + ACCESSORY_ID);
    if (DEBUG_LOG) {
        pollTimer = setInterval(tick, POLL_MS);
        tick();
    }
}

function stop() {
    started = false;
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    gameInstance = null;
    lastSignature = "";
    lastLocation = null;
}

function getState() {
    try {
        const UE = require("ue");
        if (!gameInstance) {
            gameInstance = require("puerts").argv.getByName("GameInstance");
        }
        if (!gameInstance) {
            return null;
        }
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (!pc || !player) {
            return null;
        }
        const accessory = readAccessoryState(UE, pc);
        const ability = readDanceFanAbility(UE, player);
        if (!accessory.equipped) {
            return {
                equipped: false,
                level: accessory.level,
                distance: 0,
                bonus: 0,
                maxAmp: 0,
                maxDistance: 2000,
            };
        }
        if (!ability) {
            return null;
        }
        const maxAmp = ability.maxAmplification > 0
            ? ability.maxAmplification
            : (accessory.level >= 2 ? 0.6 : 0.4);
        const multiplier = ability.distanceDamageMultiplier > 0
            ? ability.distanceDamageMultiplier
            : maxAmp / 2000;
        const distance = Math.max(0, ability.totalDistance);
        return {
            equipped: true,
            level: accessory.level,
            distance,
            bonus: Math.min(distance * multiplier, maxAmp),
            maxAmp,
            maxDistance: multiplier > 0 ? maxAmp / multiplier : 2000,
        };
    }
    catch (_) {
        return null;
    }
}

exports.start = start;
exports.stop = stop;
exports.getState = getState;
