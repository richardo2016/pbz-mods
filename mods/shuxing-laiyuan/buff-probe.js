"use strict";
// Buff/伤害探针（只读），由 shuxing-laiyuan 启动。
// 读玩家 ASC 的 active GameplayEffect，变化时打印 Def.Modifiers + Spec.Modifiers。
// 同时挂 GAS 的 WaitForAttributeChanged / WaitGameplayEffectApplied 回调。

const TAG = "[Buff探针]";
const POLL_MS = 1000;
const ATTR_NAMES = ["Health", "Health_Max", "Attack", "Shachi_Max", "Shachi_Attack"];

let gameInstance = null;
let timer = null;
let lastBuffSig = "";
let lastAttrSig = "";
let damageProbed = false;
let damageAttempts = 0;
let callbacksReady = false;
let watchers = [];
let changeListener = null;

function log(message) {
    try {
        console.warn(TAG + " " + message);
    }
    catch (_) {
        // ignore
    }
}

function classOf(widget) {
    try {
        return widget.GetClass().GetName();
    }
    catch (_) {
        return "?";
    }
}

function nameOf(widget) {
    try {
        return widget.GetName();
    }
    catch (_) {
        return classOf(widget);
    }
}

function desiredSize(widget) {
    try {
        const s = widget.GetDesiredSize();
        return Number(s.X) + "x" + Number(s.Y);
    }
    catch (_) {
        return "?";
    }
}

function visibilityOf(widget) {
    try {
        return Number(widget.GetVisibility());
    }
    catch (_) {
        return "?";
    }
}

function childrenOf(widget) {
    const kids = [];
    try {
        if (typeof widget.GetChildrenCount === "function") {
            const count = Number(widget.GetChildrenCount());
            for (let i = 0; i < count; i++) {
                const child = widget.GetChildAt(i);
                if (child) {
                    kids.push(child);
                }
            }
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (typeof widget.GetContent === "function") {
            const content = widget.GetContent();
            if (content) {
                kids.push(content);
            }
        }
    }
    catch (_) {
        // ignore
    }
    try {
        const root = widget.WidgetTree && widget.WidgetTree.RootWidget;
        if (root && kids.indexOf(root) < 0) {
            kids.push(root);
        }
    }
    catch (_) {
        // ignore
    }
    return kids;
}

function readText(widget) {
    const parts = [];
    const push = (value) => {
        if (!value) {
            return;
        }
        try {
            const text = typeof value.ToString === "function" ? value.ToString() : String(value);
            if (text) {
                parts.push(text);
            }
        }
        catch (_) {
            // ignore
        }
    };
    try {
        if (typeof widget.GetText === "function") {
            push(widget.GetText());
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (widget.Text !== undefined) {
            push(widget.Text);
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (typeof widget.GetDisplayText === "function") {
            push(widget.GetDisplayText());
        }
    }
    catch (_) {
        // ignore
    }
    return parts.join(" / ");
}

function attrName(attr) {
    if (!attr) {
        return "?";
    }
    try {
        if (attr.AttributeName) {
            return String(attr.AttributeName);
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (typeof attr.GetName === "function") {
            return String(attr.GetName());
        }
    }
    catch (_) {
        // ignore
    }
    return "?";
}

function getASC(player) {
    const UE = require("ue");
    try {
        const asc = UE.AbilitySystemBlueprintLibrary.GetAbilitySystemComponent(player);
        if (asc) {
            return asc;
        }
    }
    catch (_) {
        // ignore
    }
    try {
        return player.AbilitySystemComponent || null;
    }
    catch (_) {
        return null;
    }
}

function collectBuffs(asc) {
    const out = [];
    try {
        const list = asc.ActiveGameplayEffects
            && asc.ActiveGameplayEffects.GameplayEffects_Internal;
        const count = list && typeof list.Num === "function" ? Number(list.Num()) : 0;
        for (let i = 0; i < count; i++) {
            const active = list.Get(i);
            const spec = active && active.Spec;
            if (!spec) {
                continue;
            }
            const def = spec.Def;
            const name = def ? classOf(def) : "?";
            let policy = "?";
            try {
                policy = def ? String(def.DurationPolicy) : "?";
            }
            catch (_) {
                policy = "?";
            }
            const mods = [];
            const modsDetailed = [];
            try {
                const defMods = def && def.Modifiers;
                const defCount = defMods && typeof defMods.Num === "function"
                    ? Number(defMods.Num()) : 0;
                const specMods = spec.Modifiers;
                for (let j = 0; j < defCount; j++) {
                    const info = defMods.Get(j);
                    let magnitude = null;
                    try {
                        if (specMods && j < Number(specMods.Num())) {
                            magnitude = Number(specMods.Get(j).EvaluatedMagnitude);
                        }
                    }
                    catch (_) {
                        magnitude = null;
                    }
                    mods.push(attrName(info.Attribute) + "="
                        + (magnitude === null ? "?" : magnitude)
                        + " op=" + Number(info.ModifierOp));
                    if (magnitude !== null && isFinite(magnitude)) {
                        modsDetailed.push({
                            attr: attrName(info.Attribute),
                            value: magnitude,
                            op: Number(info.ModifierOp),
                        });
                    }
                }
            }
            catch (_) {
                // ignore
            }
            if (mods.length === 0) {
                try {
                    const attrs = spec.ModifiedAttributes;
                    const attrCount = attrs && typeof attrs.Num === "function"
                        ? Number(attrs.Num()) : 0;
                    for (let j = 0; j < attrCount; j++) {
                        const item = attrs.Get(j);
                        mods.push(attrName(item.Attribute) + "="
                            + Number(item.TotalMagnitude));
                        modsDetailed.push({
                            attr: attrName(item.Attribute),
                            value: Number(item.TotalMagnitude),
                            op: 0,
                        });
                    }
                }
                catch (_) {
                    // ignore
                }
            }
            out.push({
                name,
                stack: Number(spec.StackCount || 0),
                level: Number(spec.Level || 0),
                duration: Number(spec.duration || 0),
                period: Number(spec.Period || 0),
                policy,
                mods,
                modsDetailed,
            });
        }
    }
    catch (error) {
        log("collect buffs failed: " + error);
    }
    return out;
}

function buffSignature(buffs) {
    return buffs.map((b) => b.name + "#" + b.stack + "#" + b.mods.join(",")).join("|");
}

function logBuffs(buffs) {
    if (buffs.length === 0) {
        log("buffs: none");
        return;
    }
    log("buffs count=" + buffs.length);
    for (const buff of buffs) {
        log("buff " + buff.name
            + " stack=" + buff.stack
            + " lv=" + buff.level
            + " dur=" + buff.duration
            + " period=" + buff.period
            + " policy=" + buff.policy
            + " mods=[" + buff.mods.join(", ") + "]");
    }
}

function readAttr(character, name) {
    const UE = require("ue");
    try {
        const attr = UE.PBZBlueprintFunctionLibrary.MakeAttribute(
            name, UE.BasicAttributeSet.StaticClass());
        return Number(UE.PBZBlueprintFunctionLibrary.GetAttributeFromCharacter(character, attr));
    }
    catch (_) {
        return null;
    }
}

function logAttrsIfChanged(player) {
    const values = {};
    for (const name of ATTR_NAMES) {
        values[name] = readAttr(player, name);
    }
    const signature = JSON.stringify(values);
    if (signature === lastAttrSig) {
        return;
    }
    lastAttrSig = signature;
    const parts = [];
    for (const name of ATTR_NAMES) {
        parts.push(name + "=" + (values[name] === null ? "?" : values[name]));
    }
    log("attrs " + parts.join(" "));
    notifyChange();
}

const CN_NAMES = {
    Attack: "攻击",
    ShachiAttack: "杀气攻击",
    SprintSpeed: "冲刺速度",
    Shachi: "杀气",
    Shachi_Max: "杀气上限",
    Shachi_Min: "杀气下限",
    Health: "生命",
    Health_Max: "生命上限",
    Infliction_Max: "异常上限",
    UltimateCharge: "绝技充能",
    UltimateChargeCount_Max: "绝技次数上限",
    SpiritShadow: "暗源",
    SpiritShadow_Max: "暗源上限",
    Amplification_Physical: "物理增幅",
    Amplification_Elemental: "元素增幅",
    Amplification_ImpactShachi: "冲击杀气增幅",
    Amplification_ReflectShachi: "反弹杀气增幅",
    TakenReductionMultiplier_Physical: "物理受伤倍率",
    TakenReductionMultiplier_Elemental: "元素受伤倍率",
    StatusInflictionDecrementRate: "异常抗性速度",
    MindDustAdditiveMultiplier: "灵韵掉落倍率",
    StanceShachiCost: "架势杀气消耗",
};

const ATTR_ORDER = [
    "Attack", "ShachiAttack", "SprintSpeed", "Shachi", "Shachi_Max", "Shachi_Min",
    "Health", "Health_Max", "Infliction_Max",
    "UltimateCharge", "UltimateChargeCount_Max",
    "SpiritShadow", "SpiritShadow_Max",
    "Amplification_Physical", "Amplification_Elemental",
    "Amplification_ImpactShachi", "Amplification_ReflectShachi",
    "TakenReductionMultiplier_Physical", "TakenReductionMultiplier_Elemental",
    "StatusInflictionDecrementRate", "MindDustAdditiveMultiplier",
    "StanceShachiCost",
];

// 这些属性越低越好：受伤倍率、架势消耗等。
const LOWER_IS_BETTER = {
    TakenReductionMultiplier_Physical: true,
    TakenReductionMultiplier_Elemental: true,
    StanceShachiCost: true,
};

function isBeneficial(key, item) {
    const lower = !!LOWER_IS_BETTER[key];
    if (item.override !== null) {
        return lower ? item.override <= 1 : item.override >= 0;
    }
    const hasMult = Math.abs(item.mult - 1) > 0.0001;
    if (hasMult) {
        if (item.add !== 0) {
            const result = (1 + item.add) * item.mult;
            return lower ? result <= 1 : (item.add >= 0 && item.mult >= 1);
        }
        return lower ? item.mult <= 1 : item.mult >= 1;
    }
    return lower ? item.add <= 0 : item.add >= 0;
}

function round2(value) {
    return Math.round(Number(value) * 100) / 100;
}

function isPercentAddKey(key) {
    return /^(Amplification_|MindDustAdditiveMultiplier)/.test(key);
}

function formatPercent(value) {
    const percent = round2(Number(value) * 100);
    return (percent > 0 ? "+" : "") + percent + "%";
}

function summarizeBuffs(buffs) {
    const map = {};
    for (const buff of buffs) {
        for (const mod of buff.modsDetailed || []) {
            const item = map[mod.attr] || {
                key: mod.attr,
                add: 0,
                mult: 1,
                override: null,
            };
            if (mod.op === 3) {
                item.override = mod.value;
            }
            else if (mod.op === 1 || mod.op === 4) {
                item.mult *= mod.value;
            }
            else {
                item.add += mod.value;
            }
            map[mod.attr] = item;
        }
    }
    const rows = [];
    for (const key of Object.keys(map)) {
        const item = map[key];
        let formula = "";
        let beneficial = true;
        if (item.override !== null) {
            formula = "= " + (isPercentAddKey(key)
                ? formatPercent(item.override)
                : round2(item.override));
            beneficial = isBeneficial(key, item);
        }
        else {
            const parts = [];
            const percentAdd = isPercentAddKey(key);
            if (Math.abs(item.add) > 0.0001) {
                parts.push(percentAdd
                    ? formatPercent(item.add)
                    : (item.add > 0 ? "+" : "") + round2(item.add));
            }
            if (Math.abs(item.mult - 1) > 0.0001) {
                parts.push("×" + round2(item.mult));
            }
            if (!parts.length) {
                continue;
            }
            if (item.add !== 0 && Math.abs(item.mult - 1) > 0.0001) {
                formula = percentAdd
                    ? parts.join(" ") + " = " + formatPercent((1 + item.add) * item.mult - 1)
                    : parts.join(" ") + " = " + round2(item.add * item.mult);
                beneficial = isBeneficial(key, item);
            }
            else if (Math.abs(item.mult - 1) > 0.0001) {
                const pct = round2((item.mult - 1) * 100);
                if (/^TakenReductionMultiplier_/.test(key)) {
                    formula = item.mult <= 1
                        ? "×" + round2(item.mult) + " = 减伤 " + Math.abs(pct) + "%"
                        : "×" + round2(item.mult) + " = 受伤 +" + pct + "%";
                }
                else if (key === "StanceShachiCost") {
                    formula = item.mult <= 1
                        ? "×" + round2(item.mult) + " = 消耗 " + pct + "%"
                        : "×" + round2(item.mult) + " = 消耗 +" + pct + "%";
                }
                else {
                    formula = parts[0] + " = " + (pct > 0 ? "+" : "") + pct + "%";
                }
                beneficial = isBeneficial(key, item);
            }
            else {
                formula = parts[0];
                beneficial = isBeneficial(key, item);
            }
        }
        const cn = CN_NAMES[key] || key;
        rows.push({
            key,
            cn,
            formula,
            beneficial,
            group: /^Amplification|^TakenReduction|^Status|^MindDust|^Stance/.test(key)
                ? "增幅/减伤"
                : "基础",
        });
    }
    rows.sort((a, b) => {
        const ia = ATTR_ORDER.indexOf(a.key);
        const ib = ATTR_ORDER.indexOf(b.key);
        if (ia >= 0 && ib >= 0) {
            return ia - ib;
        }
        if (ia >= 0) {
            return -1;
        }
        if (ib >= 0) {
            return 1;
        }
        return a.key.localeCompare(b.key);
    });
    return rows;
}

function getSummary() {
    try {
        if (!gameInstance) {
            return { rows: [], count: 0 };
        }
        const UE = require("ue");
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (!player) {
            return { rows: [], count: 0 };
        }
        const asc = getASC(player);
        if (!asc) {
            return { rows: [], count: 0 };
        }
        const buffs = collectBuffs(asc);
        return { rows: summarizeBuffs(buffs), count: buffs.length };
    }
    catch (error) {
        log("summary failed: " + error);
        return { rows: [], count: 0 };
    }
}

function setupCallbacks(player) {
    if (callbacksReady) {
        return;
    }
    const UE = require("ue");
    callbacksReady = true;
    for (const name of ["Health", "Shachi", "Attack"]) {
        try {
            const attr = UE.PBZBlueprintFunctionLibrary.MakeAttribute(
                name, UE.BasicAttributeSet.StaticClass());
            const async = UE.AbilityAsync_WaitAttributeChanged.WaitForAttributeChanged(
                player, attr, false);
            if (async && async.Changed) {
                async.Changed.Add((attribute, newValue, oldValue) => {
                    log("attr-callback " + name + " " + oldValue + " -> " + newValue);
                    notifyChange();
                });
                watchers.push(async);
                log("attr callback ok: " + name);
            }
        }
        catch (error) {
            log("attr callback failed " + name + ": " + error);
        }
    }
    try {
        const emptyFilters = () => new UE.GameplayTargetDataFilterHandle();
        const emptyReqs = () => new UE.GameplayTagRequirements();
        const async = UE.AbilityAsync_WaitGameplayEffectApplied
            .WaitGameplayEffectAppliedToActor(
                player,
                emptyFilters(),
                emptyReqs(),
                emptyReqs(),
                emptyReqs(),
                emptyReqs(),
                false,
                false);
        if (async && async.OnApplied) {
            async.OnApplied.Add(() => {
                log("ge-applied callback");
                notifyChange();
            });
            watchers.push(async);
            log("ge-applied callback ok");
        }
    }
    catch (error) {
        log("ge-applied callback failed: " + error);
    }
}

function notifyChange() {
    if (typeof changeListener !== "function") {
        return;
    }
    try {
        changeListener();
    }
    catch (error) {
        log("change listener failed: " + error);
    }
}

function probeDamageWidgets(pc) {
    if (damageProbed || damageAttempts >= 12) {
        return;
    }
    const UE = require("ue");
    damageAttempts++;
    let cls = null;
    try {
        cls = UE.Class.Load("/Game/PBZContent/UI/UINew/HUD/wb_damagehud.wb_damagehud_C");
    }
    catch (_) {
        cls = null;
    }
    if (!cls) {
        log("damage hud class not found");
        damageProbed = true;
        return;
    }
    let arr = null;
    try {
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        arr = puerts.$unref(ref);
    }
    catch (error) {
        log("damage hud scan failed: " + error);
        return;
    }
    const count = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
    if (count === 0) {
        return;
    }
    damageProbed = true;
    log("damage hud instances=" + count);
    for (let i = 0; i < count; i++) {
        const root = arr.Get(i);
        if (!root) {
            continue;
        }
        log("damage hud[" + i + "] " + classOf(root) + ":" + nameOf(root)
            + " size=" + desiredSize(root) + " vis=" + visibilityOf(root));
        const queue = [{ widget: root, depth: 0 }];
        let nodes = 0;
        while (queue.length > 0 && nodes < 120) {
            const item = queue.shift();
            nodes++;
            const widget = item.widget;
            const clsName = classOf(widget);
            if (/TextBlock|RichText|Damage|Indicator/i.test(clsName)) {
                log("damage node d" + item.depth + " " + clsName + ":" + nameOf(widget)
                    + " size=" + desiredSize(widget)
                    + " vis=" + visibilityOf(widget)
                    + " text=\"" + readText(widget) + "\"");
            }
            if (item.depth < 5) {
                for (const child of childrenOf(widget)) {
                    queue.push({ widget: child, depth: item.depth + 1 });
                }
            }
        }
    }
}

function poll() {
    try {
        const UE = require("ue");
        if (!gameInstance) {
            return;
        }
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (!pc || !player) {
            return;
        }
        const asc = getASC(player);
        if (!asc) {
            if (lastBuffSig !== "no-asc") {
                lastBuffSig = "no-asc";
                log("no AbilitySystemComponent on player");
            }
            return;
        }
        setupCallbacks(player);
        const buffs = collectBuffs(asc);
        const signature = buffSignature(buffs);
        if (signature !== lastBuffSig) {
            lastBuffSig = signature;
            logBuffs(buffs);
            notifyChange();
        }
        logAttrsIfChanged(player);
        probeDamageWidgets(pc);
    }
    catch (error) {
        log("poll failed: " + error);
    }
}

function start(instance, listener) {
    gameInstance = instance;
    changeListener = typeof listener === "function" ? listener : null;
    lastBuffSig = "";
    lastAttrSig = "";
    damageProbed = false;
    damageAttempts = 0;
    callbacksReady = false;
    watchers = [];
    log("started");
    poll();
    timer = setInterval(poll, POLL_MS);
}

function stop() {
    if (timer !== null) {
        clearInterval(timer);
        timer = null;
    }
    watchers = [];
    changeListener = null;
    gameInstance = null;
    lastBuffSig = "";
    lastAttrSig = "";
    damageProbed = false;
    damageAttempts = 0;
    callbacksReady = false;
    log("stopped");
}

module.exports = { start, stop, getSummary };
