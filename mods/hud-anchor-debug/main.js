"use strict";
// HUD 锚点边框 - 调试用。
//
// F8 显示/隐藏：玩家血条、杀气条，以及快捷格的 1px 外框。
// 边框直接挂到目标控件自己的 Overlay 上，所以不会依赖屏幕坐标换算。

const TAG = "[HUD 锚点]";
const TOGGLE_KEY = "F8";
const POLL_MS = 60;
const RETRY_MS = 1000;
const anchors = require("../_shared/hud-anchors");

const COLORS = {
    bar: [0.30, 0.72, 1.00],
    medicine: [0.35, 1.00, 0.55],
    weapon: [1.00, 0.68, 0.20],
    control: [1.00, 0.35, 0.35],
};

let gameInstance = null;
let key = null;
let wasDown = false;
let visible = false;
let entries = [];
let pollTimer = null;
let retryTimer = null;

function log(message) {
    try {
        console.warn(TAG + " " + message);
    }
    catch (_) {
        // ignore
    }
}

function makeKey(UE) {
    try {
        return new UE.Key(TOGGLE_KEY);
    }
    catch (_) {
        // fall through
    }
    try {
        const k = new UE.Key();
        k.KeyName = TOGGLE_KEY;
        return k;
    }
    catch (_) {
        return null;
    }
}

function colorOf(kind) {
    return COLORS[kind] || COLORS.control;
}

function line(UE, parent, color, thickness, horizontal, vertical) {
    const box = UE.NewObject(UE.SizeBox.StaticClass(), parent);
    if (horizontal === "fill") {
        box.SetHeightOverride(thickness);
    }
    else {
        box.SetWidthOverride(thickness);
    }
    const border = UE.NewObject(UE.Border.StaticClass(), box);
    border.SetBrushColor(new UE.LinearColor(color[0], color[1], color[2], 1.0));
    box.SetContent(border);
    const slot = parent.AddChildToOverlay(box);
    if (!slot) {
        return;
    }
    try {
        slot.SetHorizontalAlignment(horizontal === "fill" ? 0 : (horizontal === "right" ? 3 : 1));
        slot.SetVerticalAlignment(vertical === "fill" ? 0 : (vertical === "bottom" ? 3 : 1));
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(1000);
    }
    catch (_) {
        // keep default
    }
}

// parent 必须是 Overlay；返回一个填满 parent 的线框 Overlay。
function makeOutline(UE, parent, color, thickness) {
    const overlay = UE.NewObject(UE.Overlay.StaticClass(), parent);
    line(UE, overlay, color, thickness, "fill", "top");
    line(UE, overlay, color, thickness, "fill", "bottom");
    line(UE, overlay, color, thickness, "left", "fill");
    line(UE, overlay, color, thickness, "right", "fill");
    return overlay;
}

function attachFilledOutline(UE, host, color, anchor) {
    if (!host) {
        return false;
    }
    const outline = makeOutline(UE, host, color, 2);
    const slot = host.AddChildToOverlay(outline);
    if (!slot) {
        return false;
    }
    try {
        slot.SetHorizontalAlignment(0);
        slot.SetVerticalAlignment(0);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(1000);
    }
    catch (_) {
        // keep default
    }
    entries.push({ host, widget: outline, anchor });
    return true;
}

function attachSizedOutline(UE, host, width, height, color, anchor) {
    if (!host || !(width > 0) || !(height > 0)) {
        return false;
    }
    const frame = UE.NewObject(UE.SizeBox.StaticClass(), host);
    frame.SetWidthOverride(width);
    frame.SetHeightOverride(height);
    const outline = makeOutline(UE, frame, color, 2);
    frame.SetContent(outline);
    const slot = host.AddChildToOverlay(frame);
    if (!slot) {
        return false;
    }
    try {
        slot.SetHorizontalAlignment(1);
        slot.SetVerticalAlignment(2);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(1000);
    }
    catch (_) {
        // keep default
    }
    entries.push({ host, widget: frame, anchor });
    return true;
}

function attachActionGizmo(UE, hud) {
    try {
        const weaponUI = hud && hud.W_WeaponUI;
        const action = weaponUI && weaponUI.PureShaChiAction;
        if (!action) {
            log("g-action gizmo: action=null");
            return false;
        }
        let host = null;
        try {
            host = action.GetParent();
        }
        catch (_) {
            host = null;
        }
        if (!host) {
            host = anchors.overlayHost(action);
        }
        if (!host) {
            log("g-action gizmo: host=null");
            return false;
        }
        const transform = action.RenderTransform;
        const size = action.GetDesiredSize();
        const frame = UE.NewObject(UE.SizeBox.StaticClass(), host);
        frame.SetWidthOverride(size && size.X > 0 ? size.X : 32);
        frame.SetHeightOverride(size && size.Y > 0 ? size.Y : 32);
        const outline = makeOutline(UE, frame, [1.0, 0.0, 1.0], 2);
        frame.SetContent(outline);
        const slot = host.AddChildToOverlay(frame);
        if (!slot) {
            log("g-action gizmo: slot=null");
            return false;
        }
        slot.SetHorizontalAlignment(2);
        slot.SetVerticalAlignment(2);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(2000);
        frame.SetRenderTranslation(new UE.Vector2D(
            Number(transform.Translation.X),
            Number(transform.Translation.Y)));
        entries.push({ host, widget: frame, anchor: "g-action" });
        log("g-action gizmo host=" + anchors.describeWidget(host)
            + " trans=" + transform.Translation.X + "," + transform.Translation.Y
            + " size=" + (size ? size.X + "x" + size.Y : "?"));
        return true;
    }
    catch (error) {
        log("g-action gizmo failed: " + error);
        return false;
    }
}

function attachWidgetGizmo(UE, widget, color, label) {
    try {
        if (!widget) {
            log("gizmo " + label + ": widget=null");
            return false;
        }
        let host = null;
        try {
            host = widget.GetParent();
        }
        catch (_) {
            host = null;
        }
        if (!host) {
            host = anchors.overlayHost(widget);
        }
        if (!host) {
            log("gizmo " + label + ": host=null");
            return false;
        }
        const transform = widget.RenderTransform;
        const size = widget.GetDesiredSize();
        const width = size && size.X > 0 ? size.X : 32;
        const height = size && size.Y > 0 ? size.Y : 32;
        const frame = UE.NewObject(UE.SizeBox.StaticClass(), host);
        frame.SetWidthOverride(width);
        frame.SetHeightOverride(height);
        const outline = makeOutline(UE, frame, color, 2);
        frame.SetContent(outline);
        const slot = host.AddChildToOverlay(frame);
        if (!slot) {
            log("gizmo " + label + ": slot=null");
            return false;
        }
        let ha = 2;
        let va = 2;
        try {
            const targetSlot = widget.Slot;
            ha = targetSlot.HorizontalAlignment;
            va = targetSlot.VerticalAlignment;
            if (ha === 0 && va === 0) {
                ha = 2;
                va = 2;
            }
        }
        catch (_) {
            // use centered fallback
        }
        slot.SetHorizontalAlignment(ha);
        slot.SetVerticalAlignment(va);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(2000);
        frame.SetRenderTranslation(new UE.Vector2D(
            Number(transform.Translation.X),
            Number(transform.Translation.Y)));
        entries.push({ host, widget: frame, anchor: label });
        log("gizmo " + label + " host=" + anchors.describeWidget(host)
            + " trans=" + transform.Translation.X + "," + transform.Translation.Y
            + " size=" + width + "x" + height + " align=" + ha + "," + va);
        return true;
    }
    catch (error) {
        log("gizmo " + label + " failed: " + error);
        return false;
    }
}

function clearEntries() {
    for (const entry of entries) {
        try {
            if (entry.host && entry.widget && typeof entry.host.RemoveChild === "function") {
                entry.host.RemoveChild(entry.widget);
            }
            if (entry.widget && typeof entry.widget.RemoveFromParent === "function") {
                entry.widget.RemoveFromParent();
            }
        }
        catch (_) {
            // ignore
        }
    }
    entries = [];
}

function dumpTagMap(label, map) {
    if (!map) {
        log(label + "=null");
        return;
    }
    let count = 0;
    try {
        const max = map.GetMaxIndex();
        for (let i = 0; i <= max; i++) {
            if (!map.IsValidIndex(i)) {
                continue;
            }
            const key = map.GetKey(i);
            const value = map.Get(key);
            const tag = key && key.TagName ? key.TagName : String(key);
            log(label + "[" + tag + "]=" + value);
            count++;
        }
    }
    catch (error) {
        log(label + " dump failed: " + error);
    }
    if (count === 0) {
        log(label + "=<empty>");
    }
}

function dumpGEUIDataArray(label, array) {
    if (!array) {
        log(label + "=null");
        return;
    }
    try {
        const count = Number(array.Num());
        log(label + " count=" + count);
        for (let i = 0; i < count; i++) {
            const item = array.Get(i);
            const tag = item && item.GETag && item.GETag.TagName
                ? item.GETag.TagName
                : "?";
            log(label + "[" + i + "] " + tag + "=" + (item ? item.GEValue : "?"));
        }
    }
    catch (error) {
        log(label + " dump failed: " + error);
    }
}

function dumpGEDisplayArray(label, array, UE, level, maxLevel) {
    if (!array) {
        log(label + "=null");
        return;
    }
    try {
        const count = Number(array.Num());
        log(label + " count=" + count);
        for (let i = 0; i < count; i++) {
            const item = array.Get(i);
            let desc = "";
            try {
                if (item && item.GEDescription && item.GEDescription.ValueCache) {
                    desc = UE.KismetTextLibrary.Conv_TextToString(item.GEDescription.ValueCache);
                }
            }
            catch (_) {
                desc = "?";
            }
            let namespace = "?";
            let key = "?";
            try {
                if (item && item.GEDescription) {
                    namespace = item.GEDescription.Namespace || "";
                    key = item.GEDescription.Key || "";
                }
            }
            catch (_) {
                // ignore
            }
            let curveInfo = "curve=none";
            try {
                const curve = item && item.CurveFloat && item.CurveFloat.LoadSynchronous();
                if (curve && typeof curve.GetFloatValue === "function") {
                    const normalized = maxLevel > 1 ? (level - 1) / (maxLevel - 1) : 1;
                    curveInfo = "curve(level)=" + curve.GetFloatValue(level)
                        + " curve(level-1)=" + curve.GetFloatValue(level - 1)
                        + " curve(norm)=" + curve.GetFloatValue(normalized);
                }
            }
            catch (_) {
                curveInfo = "curve=?";
            }
            log(label + "[" + i + "] desc=" + desc + " default=" + (item ? item.DefaultValue : "?")
                + " ns=" + namespace + " key=" + key + " " + curveInfo);
        }
    }
    catch (error) {
        log(label + " dump failed: " + error);
    }
}

function dumpShaqiWeaponData(backpack, weaponID, level, UE) {
    try {
        const data = backpack.GetShaqiWeaponTableData(weaponID);
        if (!data) {
            log("readout shadow-data=null");
            return;
        }
        log("readout shadow-data ItemId=" + data.ItemId);
        dumpGEUIDataArray("readout shadow-default-ge", data.DefaultGEUIData);
        const levels = data.ShaChiWeaponUpLevelData;
        if (!levels) {
            log("readout shadow-levels=null");
            return;
        }
        const count = Number(levels.Num());
        dumpGEDisplayArray("readout shadow-ui-display", data.UIAttributeDatas, UE, level, count);
        log("readout shadow-levels count=" + count + " currentLevel=" + level);
        const index = Math.max(0, Math.min(count - 1, Number(level) - 1));
        if (count > 0 && levels.IsValidIndex(index)) {
            const levelData = levels.Get(index);
            log("readout shadow-level[" + index + "] AttackMultipliers="
                + (levelData ? levelData.AttackMultipliers : "?"));
            dumpGEUIDataArray("readout shadow-level-ge", levelData && levelData.GEUIDataArray);
        }
    }
    catch (error) {
        log("readout shadow-data failed: " + error);
    }
}

function widgetChildren(widget) {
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
        // not a panel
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
        // not a content widget
    }
    try {
        const root = widget.WidgetTree && widget.WidgetTree.RootWidget;
        if (root && kids.indexOf(root) < 0) {
            kids.push(root);
        }
    }
    catch (_) {
        // not a user widget
    }
    return kids;
}

function widgetFullName(widget) {
    try {
        return widget.GetFullName();
    }
    catch (_) {
        return "?";
    }
}

function widgetSlotText(widget) {
    try {
        const slot = widget.Slot;
        if (!slot) {
            return "none";
        }
        let text = "";
        try {
            text += "class=" + slot.GetClass().GetName();
        }
        catch (_) {
            text += "class=?";
        }
        try {
            text += " h=" + slot.HorizontalAlignment + " v=" + slot.VerticalAlignment;
        }
        catch (_) {
            text += " align=?";
        }
        try {
            const p = slot.Padding;
            text += " padding=" + [p.Left, p.Top, p.Right, p.Bottom].join(",");
        }
        catch (_) {
            text += " padding=?";
        }
        try {
            const position = slot.GetPosition();
            text += " pos=" + position.X + "," + position.Y;
        }
        catch (_) {
            // not a canvas slot
        }
        try {
            const size = slot.GetSize();
            text += " size=" + size.X + "," + size.Y;
        }
        catch (_) {
            // not a canvas slot
        }
        return text;
    }
    catch (_) {
        return "?";
    }
}

function parentChainText(widget, depth) {
    const chain = [];
    let current = widget;
    for (let i = 0; i < depth && current; i++) {
        chain.push(anchors.describeWidget(current)
            + " [" + widgetFullName(current) + "]");
        try {
            current = current.GetParent();
        }
        catch (_) {
            break;
        }
    }
    return chain.join(" <- ");
}

function dumpWeaponTreeNode(label, widget, depth) {
    if (!widget) {
        return;
    }
    const details = anchors.describeWidget(widget);
    let vis = "?";
    let opacity = "?";
    try {
        vis = widget.GetVisibility();
    }
    catch (_) {
        // ignore
    }
    try {
        opacity = widget.GetRenderOpacity();
    }
    catch (_) {
        // ignore
    }
    log("tree " + label + " " + details
        + " full=" + widgetFullName(widget)
        + " vis=" + vis + " opacity=" + opacity);
    log("tree " + label + " slot=" + widgetSlotText(widget));
    log("tree " + label + " chain=" + parentChainText(widget, depth));
    let kids = [];
    try {
        kids = widgetChildren(widget);
    }
    catch (_) {
        kids = [];
    }
    if (kids.length > 0) {
        log("tree " + label + " children=" + kids.length);
        for (let i = 0; i < kids.length && i < 20; i++) {
            log("tree " + label + " child[" + i + "] "
                + anchors.describeWidget(kids[i]) + " full=" + widgetFullName(kids[i]));
        }
    }
}

function dumpWeaponTree(hud, UE) {
    try {
        const weaponUI = hud && hud.W_WeaponUI;
        if (!weaponUI) {
            log("tree weaponUI=null");
            return;
        }
        const root = weaponUI.WidgetTree && weaponUI.WidgetTree.RootWidget;
        log("tree weaponUI=" + anchors.describeWidget(weaponUI));
        const matches = [];
        const queue = [root];
        let count = 0;
        while (queue.length > 0 && count < 3000) {
            const widget = queue.shift();
            if (!widget) {
                continue;
            }
            count++;
            const text = anchors.describeWidget(widget) + " " + widgetFullName(widget);
            if (/PureShachi|ShaChi|Shaqi|WeaponIcon|MainWeapon|Overlay_30|spirtiShadow|Bullet/i.test(text)) {
                matches.push(widget);
            }
            for (const child of widgetChildren(widget)) {
                queue.push(child);
            }
        }
        log("tree matched=" + matches.length + " scanned=" + count);
        for (let i = 0; i < matches.length; i++) {
            dumpWeaponTreeNode("match[" + i + "]", matches[i], 10);
        }

        // Always include the known containers even if their names change.
        const known = [
            ["Overlay_WeaponIcon", weaponUI.Overlay_WeaponIcon],
            ["MainWeaponOverlay", weaponUI.MainWeaponOverlay],
            ["MainWeaponOverlay_1", weaponUI.MainWeaponOverlay_1],
            ["Overlay_ShaChiWeapon_1", weaponUI.Overlay_ShaChiWeapon_1],
            ["Overlay_ShaChiWeapon_2", weaponUI.Overlay_ShaChiWeapon_2],
            ["spirtiShadow", weaponUI.spirtiShadow],
            ["PureShachiNum", weaponUI.PureShachiNum],
            ["CombatArtActionOverlay", weaponUI.CombatArtActionOverlay],
            ["NS_UI_PureShaChi_Full_002", weaponUI.NS_UI_PureShaChi_Full_002],
            ["NS_UI_PureShaChi_Bullet_002", weaponUI.NS_UI_PureShaChi_Bullet_002],
            ["BulletNum", weaponUI.BulletNum],
            ["BulletText", weaponUI.BulletText],
            ["BulletImage_RatioBar", weaponUI.BulletImage_RatioBar],
        ];
        for (const [name, widget] of known) {
            dumpWeaponTreeNode("known:" + name, widget, 10);
        }
    }
    catch (error) {
        log("tree dump failed: " + error);
    }
}

function dumpCombatReadouts(hud) {
    try {
        const UE = require("ue");
        dumpWeaponTree(hud, UE);
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const backpack = pc && UE.SubsystemBlueprintLibrary.GetWorldSubsystem(
            pc, UE.PBZBackPackSubsystem.StaticClass());
        if (!backpack) {
            log("readout backpack=null");
            return;
        }

        const current = Number(backpack.GetCurrentUltimateCharge());
        const max = Number(backpack.GetMaxUltimateCharge());
        log("readout pure-shachi=" + current + "/" + max);

        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (player) {
            const names = [
                "Attack", "Attack_Lv1",
                "ShachiAttack", "ShachiAttack_Lv1",
                "UltimateCharge", "UltimateCharge_Max",
                "UltimateChargeCount", "UltimateChargeCount_Max",
            ];
            for (const name of names) {
                try {
                    const attr = UE.PBZBlueprintFunctionLibrary.MakeAttribute(
                        name, UE.BasicAttributeSet.StaticClass());
                    const value = UE.PBZBlueprintFunctionLibrary.GetAttributeFromCharacter(player, attr);
                    log("readout attr " + name + "=" + value);
                }
                catch (error) {
                    log("readout attr " + name + " failed: " + error);
                }
            }
        }

        const index = Number(backpack.GetCurrentShaqiWeaponIndex());
        const weapons = backpack.GetShaqiWeapons();
        let weaponID = "";
        try {
            if (weapons && weapons.IsValidIndex(index)) {
                weaponID = weapons.Get(index);
            }
        }
        catch (_) {
            weaponID = "";
        }
        const level = weaponID ? Number(backpack.GetWeaponLevel(weaponID, false)) : 0;
        log("readout shadow-weapon index=" + index + " id=" + weaponID + " level=" + level);
        if (weaponID) {
            dumpTagMap("readout shadow-combat-l1", backpack.GetWeaponCombatAttribute(weaponID, false, 1));
            dumpTagMap("readout shadow-combat-l30", backpack.GetWeaponCombatAttribute(weaponID, false, level));
            dumpTagMap("readout shadow-ui-ui", backpack.GetWeaponCurrentGEUIData(weaponID, false, false));
            dumpTagMap("readout shadow-ui-combat", backpack.GetWeaponCurrentGEUIData(weaponID, false, true));
            dumpShaqiWeaponData(backpack, weaponID, level, UE);
            try {
                const data = backpack.GetShaqiWeaponTableData(weaponID);
                const config = data && data.WeaponConfig && data.WeaponConfig.LoadSynchronous();
                if (config) {
                    const puerts = require("puerts");
                    const power = puerts.$ref(0);
                    const shachiPower = puerts.$ref(0);
                    try {
                        UE.PBZ_WeaponConfigBase.GetWeaponPower(
                            config, player, power, shachiPower);
                        log("readout shadow-power power=" + puerts.$unref(power)
                            + " shachiPower=" + puerts.$unref(shachiPower));
                    }
                    catch (error) {
                        log("readout shadow-power failed: " + error);
                    }
                    const isNormal = puerts.$ref(false);
                    const success = puerts.$ref(false);
                    const map = UE.PBZBackPackSubsystem.GetWeaponGEUIDataByConfig(
                        config, isNormal, success);
                    log("readout shadow-config success=" + puerts.$unref(success)
                        + " isNormal=" + puerts.$unref(isNormal));
                    dumpTagMap("readout shadow-config-ui", map);
                }
                else {
                    log("readout shadow-config=none");
                }
            }
            catch (error) {
                log("readout shadow-config failed: " + error);
            }
        }

        const weaponUI = hud.W_WeaponUI;
        if (weaponUI) {
            const candidates = [
                ["PureShachiNum", weaponUI.PureShachiNum],
                ["PureShachiImage", weaponUI.PureShachiImage],
                ["PureShaChiAction", weaponUI.PureShaChiAction],
                ["CombatArtActionOverlay", weaponUI.CombatArtActionOverlay],
                ["ShaChiAbilityAction", weaponUI.ShaChiAbilityAction],
                ["ShaqiWeapon", weaponUI.ShaqiWeapon],
                ["Overlay_ShaChiWeapon_1", weaponUI.Overlay_ShaChiWeapon_1],
                ["Overlay_ShaChiWeapon_2", weaponUI.Overlay_ShaChiWeapon_2],
            ];
            for (const [name, widget] of candidates) {
                const slot = anchors.findSlotOverlay(widget);
                log("readout widget " + name + "=" + anchors.describeWidget(widget)
                    + " slot=" + anchors.describeWidget(slot));
            }
        }
    }
    catch (error) {
        log("readout failed: " + error);
    }
}

function drawBorders(hud) {
    const UE = require("ue");
    const quick = hud.WB_quickslot;
    if (quick) {
        const parentOf = (w) => {
            try {
                return w && w.GetParent ? w.GetParent() : null;
            }
            catch (_) {
                return null;
            }
        };
        log("quick BottomAction=" + anchors.describeWidget(quick.BottomAction)
            + " parent=" + anchors.describeWidget(parentOf(quick.BottomAction)));
        log("quick BottomMedicineNum=" + anchors.describeWidget(quick.BottomMedicineNum)
            + " parent=" + anchors.describeWidget(parentOf(quick.BottomMedicineNum)));
        log("quick bg_1=" + anchors.describeWidget(quick.bg_1)
            + " Icon_next=" + anchors.describeWidget(quick.Icon_next));
    }
    const geometry = anchors.resolveBarGeometry(hud);
    if (geometry) {
        const hpHost = anchors.overlayHost(geometry.hpBar);
        const shachiHost = anchors.overlayHost(geometry.shachiBar);
        if (attachSizedOutline(UE, hpHost, geometry.hpEnd, geometry.height, COLORS.bar, "hp-bar")) {
            log("outline hp-bar width=" + geometry.hpEnd + " height=" + geometry.height
                + " host=" + anchors.describeWidget(hpHost));
        }
        if (attachSizedOutline(UE, shachiHost, geometry.shachiEnd, geometry.shachiHeight,
            COLORS.bar, "shachi-bar")) {
            log("outline shachi-bar width=" + geometry.shachiEnd + " height=" + geometry.shachiHeight
                + " host=" + anchors.describeWidget(shachiHost));
        }
    }

    const controls = anchors.collectAnchors(hud);
    for (const anchor of controls) {
        const color = colorOf(anchor.kind);
        if (attachFilledOutline(UE, anchor.host, color, anchor.id)) {
            log("outline " + anchor.id + " " + anchors.describeWidget(anchor.widget)
                + " host=" + anchors.describeWidget(anchor.host));
        }
        else {
            log("outline skipped " + anchor.id + " (no overlay host)");
        }
    }
    attachActionGizmo(UE, hud);
    const weaponUI = hud && hud.W_WeaponUI;
    if (weaponUI) {
        attachWidgetGizmo(UE, weaponUI.PureShachiImage, [0.25, 1.0, 0.35], "pure-shachi-icon");
        attachWidgetGizmo(UE, weaponUI.PureShachiNum, [0.25, 1.0, 0.35], "pure-shachi-count");
        attachWidgetGizmo(UE, weaponUI.NS_UI_PureShaChi_Bullet_002,
            [1.0, 0.75, 0.1], "pure-shachi-bullet-002");
        attachWidgetGizmo(UE, weaponUI.ShaChiAbilityAction, [1.0, 0.25, 0.25], "shadow-weapon-key");
        attachWidgetGizmo(UE, weaponUI.BulletNum, [0.25, 0.8, 1.0], "shadow-source-count");
    }
    applyVisibility(visible);
    log("drawn=" + entries.length + " visible=" + visible);
}

function ensureBorders() {
    if (entries.length > 0) {
        return true;
    }
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return false;
        }
        let hud = null;
        try {
            hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
        }
        catch (_) {
            hud = null;
        }
        if (!hud) {
            return false;
        }
        drawBorders(hud);
        dumpCombatReadouts(hud);
        return entries.length > 0;
    }
    catch (error) {
        log("attach failed: " + error);
        return false;
    }
}

function applyVisibility(show) {
    const UE = require("ue");
    const visibility = show ? UE.ESlateVisibility.Visible : UE.ESlateVisibility.Collapsed;
    for (const entry of entries) {
        try {
            entry.widget.SetVisibility(visibility);
        }
        catch (_) {
            // ignore
        }
    }
}

function setVisible(next) {
    visible = next;
    applyVisibility(visible);
    log(visible ? "shown" : "hidden");
}

function toggle() {
    setVisible(!visible);
}

function poll() {
    try {
        const UE = require("ue");
        if (!gameInstance) {
            gameInstance = require("puerts").argv.getByName("GameInstance");
        }
        if (!key) {
            key = makeKey(UE);
            if (key) {
                log("toggle key: " + TOGGLE_KEY);
            }
        }
        if (!gameInstance || !key) {
            return;
        }
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return;
        }
        const down = !!pc.IsInputKeyDown(key);
        if (down && !wasDown) {
            toggle();
        }
        wasDown = down;
    }
    catch (_) {
        // world not ready
    }
}

function stop() {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    if (retryTimer !== null) {
        clearInterval(retryTimer);
        retryTimer = null;
    }
    clearEntries();
    gameInstance = null;
    key = null;
    wasDown = false;
    log("stopped");
}

function start() {
    gameInstance = require("puerts").argv.getByName("GameInstance");
    if (!gameInstance) {
        log("no game instance");
    }
    ensureBorders();
    pollTimer = setInterval(poll, POLL_MS);
    retryTimer = setInterval(ensureBorders, RETRY_MS);
    log("started");
}

start();

exports.stop = stop;
exports.ready = true;
