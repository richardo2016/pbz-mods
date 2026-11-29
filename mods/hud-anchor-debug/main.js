"use strict";
// HUD 锚点边框 - 调试用。
//
// F8 显示/隐藏：玩家血条、杀气条，以及快捷格的 1px 外框。
// 边框直接挂到目标控件自己的 Overlay 上，所以不会依赖屏幕坐标换算。

const TAG = "[HUD 锚点]";
const TOGGLE_KEY = "F8";
const PROBE_KEY = "F9";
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
let probeKey = null;
let wasDown = false;
let probeWasDown = false;
let visible = false;
let entries = [];
let pollTimer = null;
let retryTimer = null;
let characterProbeTimer = null;
let lastCharacterProbeSignature = "";
let appearanceTextSig = "";
let appearanceWasVisible = false;
let appearanceEntries = [];
let tabListProbed = false;
let actionHintsProbed = false;
let universalActionsProbed = false;
let equipmentProbed = false;
let equipmentDescRetries = 0;
let actionBarButtonsProbed = false;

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

function safeClassOf(widget) {
    try {
        return widget.GetClass().GetName();
    }
    catch (_) {
        return "?";
    }
}

function safeNameOf(widget) {
    try {
        return widget.GetName();
    }
    catch (_) {
        return safeClassOf(widget);
    }
}

function safeFullNameOf(widget) {
    try {
        return widget.GetFullName();
    }
    catch (_) {
        return safeNameOf(widget);
    }
}

function canHostOverlay(widget) {
    return !!widget && typeof widget.AddChildToOverlay === "function";
}

function safeParent(widget) {
    try {
        return widget.GetParent();
    }
    catch (_) {
        return null;
    }
}

function ownRootOverlay(widget) {
    try {
        const root = widget.WidgetTree && widget.WidgetTree.RootWidget;
        return canHostOverlay(root) ? root : null;
    }
    catch (_) {
        return null;
    }
}

function nearestOverlay(widget, maxDepth) {
    let current = widget;
    for (let i = 0; i < (maxDepth || 10) && current; i++) {
        if (canHostOverlay(current)) {
            return current;
        }
        current = safeParent(current);
    }
    return null;
}

function translationOf(widget) {
    try {
        const tr = widget.RenderTransform;
        return { x: Number(tr.Translation.X), y: Number(tr.Translation.Y) };
    }
    catch (_) {
        return { x: 0, y: 0 };
    }
}

function geometryRectOf(widget) {
    if (!widget) {
        return null;
    }
    const UE = require("ue");
    const fns = ["GetCachedGeometry", "GetTickSpaceGeometry", "GetPaintSpaceGeometry"];
    for (const fn of fns) {
        try {
            if (typeof widget[fn] !== "function") {
                continue;
            }
            const geometry = widget[fn]();
            if (!geometry) {
                continue;
            }
            const topLeft = UE.SlateBlueprintLibrary.LocalToAbsolute(
                geometry, new UE.Vector2D(0, 0));
            const absoluteSize = UE.SlateBlueprintLibrary.GetAbsoluteSize(geometry);
            const localSize = UE.SlateBlueprintLibrary.GetLocalSize(geometry);
            const w = Number(absoluteSize && absoluteSize.X);
            const h = Number(absoluteSize && absoluteSize.Y);
            if (isFinite(w) && isFinite(h) && w > 0 && h > 0) {
                return {
                    x: Number(topLeft.X),
                    y: Number(topLeft.Y),
                    w,
                    h,
                    localW: Number(localSize && localSize.X),
                    localH: Number(localSize && localSize.Y),
                    via: fn,
                };
            }
        }
        catch (_) {
            // try next geometry accessor
        }
    }
    return null;
}

// 把控件按绝对几何精确框到 canvasHost（必须是 Overlay）上。
// 失败返回 false，由调用方回退到近似布局。
function attachAbsoluteGizmo(UE, canvasHost, widget, color, label) {
    if (!canvasHost || !widget) {
        return false;
    }
    const canvasRect = geometryRectOf(canvasHost);
    const widgetRect = geometryRectOf(widget);
    if (!canvasRect || !widgetRect) {
        return false;
    }
    const sx = canvasRect.localW > 0 ? canvasRect.w / canvasRect.localW : 1;
    const sy = canvasRect.localH > 0 ? canvasRect.h / canvasRect.localH : 1;
    const localX = (widgetRect.x - canvasRect.x) / (sx || 1);
    const localY = (widgetRect.y - canvasRect.y) / (sy || 1);
    const width = widgetRect.w / (sx || 1);
    const height = widgetRect.h / (sy || 1);
    if (!isFinite(localX) || !isFinite(localY) || !(width > 0) || !(height > 0)) {
        return false;
    }
    const frame = UE.NewObject(UE.SizeBox.StaticClass(), canvasHost);
    frame.SetWidthOverride(width);
    frame.SetHeightOverride(height);
    const outline = makeOutline(UE, frame, color, 2);
    frame.SetContent(outline);
    const slot = canvasHost.AddChildToOverlay(frame);
    if (!slot) {
        return false;
    }
    // 注意：UMG 里 0 = Fill，会把 SizeBox 拉满画布；这里必须用 1 = Left/Top。
    slot.SetHorizontalAlignment(1);
    slot.SetVerticalAlignment(1);
    slot.SetPadding(new UE.Margin(0, 0, 0, 0));
    slot.SetZOrder(3000);
    frame.SetRenderTranslation(new UE.Vector2D(localX, localY));
    entries.push({ host: canvasHost, widget: frame, anchor: label });
    log("gizmo " + label + " mode=absolute via=" + widgetRect.via
        + " host=" + anchors.describeWidget(canvasHost)
        + " local=" + localX.toFixed(1) + "," + localY.toFixed(1)
        + " size=" + width.toFixed(1) + "x" + height.toFixed(1));
    return true;
}

// 收集 descriptionRoot 到 stopAt 之间的所有 Overlay 祖先及其绝对矩形。
function ancestorOverlays(widget, stopAt) {
    const out = [];
    let current = safeParent(widget);
    for (let i = 0; i < 20 && current; i++) {
        if (canHostOverlay(current)) {
            const rect = geometryRectOf(current);
            if (rect) {
                out.push({ widget: current, rect });
            }
        }
        if (current === stopAt) {
            break;
        }
        current = safeParent(current);
    }
    return out;
}

// 选一个能包住全部目标矩形、且面积最小的祖先 Overlay 作为画布。
function pickContainingOverlay(overlays, rects) {
    let best = null;
    let bestArea = Infinity;
    for (const item of overlays) {
        const r = item.rect;
        const containsAll = rects.every((w) => w.x >= r.x - 1 && w.y >= r.y - 1
            && w.x + w.w <= r.x + r.w + 1 && w.y + w.h <= r.y + r.h + 1);
        if (!containsAll) {
            continue;
        }
        const area = r.w * r.h;
        if (area < bestArea) {
            bestArea = area;
            best = item;
        }
    }
    if (best) {
        return best;
    }
    // 没有完全包含的，就退回面积最大的那个。
    bestArea = -1;
    for (const item of overlays) {
        const area = item.rect.w * item.rect.h;
        if (area > bestArea) {
            bestArea = area;
            best = item;
        }
    }
    return best;
}

function attachWidgetGizmo(UE, widget, color, label) {
    try {
        if (!widget) {
            log("gizmo " + label + ": widget=null");
            return false;
        }
        const size = widget.GetDesiredSize();
        const width = size && size.X > 0 ? size.X : 32;
        const height = size && size.Y > 0 ? size.Y : 32;
        const parent = safeParent(widget);
        let host = null;
        let mode = "";
        let ha = 2;
        let va = 2;
        let tx = 0;
        let ty = 0;
        if (canHostOverlay(parent)) {
            // Preferred: the widget's real parent is already an Overlay.
            host = parent;
            mode = "parent-overlay";
            try {
                ha = widget.Slot.HorizontalAlignment;
                va = widget.Slot.VerticalAlignment;
                if (ha === 0 && va === 0) {
                    ha = 2;
                    va = 2;
                }
            }
            catch (_) {
                ha = 2;
                va = 2;
            }
            const t = translationOf(widget);
            tx = t.x;
            ty = t.y;
        }
        else {
            const root = ownRootOverlay(widget);
            if (root) {
                // UserWidget: draw inside its own root Overlay, local space.
                host = root;
                mode = "own-root";
            }
            else {
                host = nearestOverlay(widget, 10);
                mode = "ancestor-overlay";
                if (host) {
                    // Approximate absolute offset by summing render translations
                    // from the widget up to (excluding) the host overlay.
                    let current = widget;
                    for (let i = 0; i < 10 && current && current !== host; i++) {
                        const t = translationOf(current);
                        tx += t.x;
                        ty += t.y;
                        current = safeParent(current);
                    }
                }
            }
        }
        if (!host) {
            log("gizmo " + label + ": host=null");
            return false;
        }
        const frame = UE.NewObject(UE.SizeBox.StaticClass(), host);
        frame.SetWidthOverride(width);
        frame.SetHeightOverride(height);
        const outline = makeOutline(UE, frame, color, 2);
        frame.SetContent(outline);
        const slot = host.AddChildToOverlay(frame);
        if (!slot) {
            log("gizmo " + label + ": slot=null mode=" + mode);
            return false;
        }
        slot.SetHorizontalAlignment(ha);
        slot.SetVerticalAlignment(va);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(2000);
        frame.SetRenderTranslation(new UE.Vector2D(tx, ty));
        entries.push({ host, widget: frame, anchor: label });
        log("gizmo " + label + " mode=" + mode + " host=" + anchors.describeWidget(host)
            + " trans=" + tx + "," + ty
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
    try {
        if (typeof widget.GetAllEntries === "function") {
            const list = widget.GetAllEntries();
            const count = list && typeof list.Num === "function" ? Number(list.Num()) : 0;
            for (let i = 0; i < count; i++) {
                const entry = list.Get(i);
                if (entry && kids.indexOf(entry) < 0) {
                    kids.push(entry);
                }
            }
        }
    }
    catch (_) {
        // not a dynamic entry box
    }
    return kids;
}

function findNamedWidget(root, name, limit) {
    if (!root) {
        return null;
    }
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < (limit || 2000)) {
        const widget = queue.shift();
        if (!widget) {
            continue;
        }
        count++;
        try {
            if (widget.GetName() === name) {
                return widget;
            }
        }
        catch (_) {
            // ignore
        }
        for (const child of widgetChildren(widget)) {
            queue.push(child);
        }
    }
    return null;
}

function findWidgetByClass(root, classSubstring, limit) {
    if (!root) {
        return null;
    }
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < (limit || 2000)) {
        const widget = queue.shift();
        if (!widget) {
            continue;
        }
        count++;
        if (safeClassOf(widget).indexOf(classSubstring) >= 0) {
            return widget;
        }
        for (const child of widgetChildren(widget)) {
            queue.push(child);
        }
    }
    return null;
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

function dumpVisibleTree(label, root, maxDepth, maxNodes) {
    if (!root) {
        return;
    }
    const queue = [{ widget: root, depth: 0 }];
    let count = 0;
    while (queue.length > 0 && count < (maxNodes || 120)) {
        const item = queue.shift();
        if (!item || !item.widget) {
            continue;
        }
        count++;
        const widget = item.widget;
        let vis = "?";
        let size = "?";
        try {
            vis = widget.GetVisibility();
        }
        catch (_) {
            // ignore
        }
        try {
            const s = widget.GetDesiredSize();
            size = s.X + "x" + s.Y;
        }
        catch (_) {
            // ignore
        }
        log("visible " + label + " d" + item.depth + " "
            + anchors.describeWidget(widget) + " size=" + size + " vis=" + vis);
        if (item.depth < (maxDepth || 5)) {
            try {
                for (const child of widgetChildren(widget)) {
                    queue.push({ widget: child, depth: item.depth + 1 });
                }
            }
            catch (_) {
                // ignore
            }
        }
    }
}

function dumpVisibleNames(label, root, maxDepth, maxNodes) {
    if (!root) {
        return;
    }
    const names = [];
    const queue = [{ widget: root, depth: 0 }];
    let count = 0;
    while (queue.length > 0 && count < (maxNodes || 180)) {
        const item = queue.shift();
        if (!item || !item.widget) {
            continue;
        }
        count++;
        const widget = item.widget;
        let vis = 1;
        let size = null;
        try {
            vis = Number(widget.GetVisibility());
        }
        catch (_) {
            // ignore
        }
        try {
            const s = widget.GetDesiredSize();
            size = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            // ignore
        }
        if (vis !== 1 && size && size.x > 0 && size.y > 0) {
            names.push(anchors.describeWidget(widget));
        }
        if (item.depth < (maxDepth || 6)) {
            try {
                for (const child of widgetChildren(widget)) {
                    queue.push({ widget: child, depth: item.depth + 1 });
                }
            }
            catch (_) {
                // ignore
            }
        }
    }
    log("visible " + label + " [" + names.length + "] " + names.join(" | "));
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
        attachWidgetGizmo(UE, weaponUI.BulletText, [1.0, 0.85, 0.25], "shadow-source-label");
        const shadowIconRoot = weaponUI.spirtiShadow;
        attachWidgetGizmo(UE, findNamedWidget(shadowIconRoot, "BulletImage_BG_1"),
            [0.25, 0.55, 1.0], "shadow-bg-1");
        attachWidgetGizmo(UE, findNamedWidget(shadowIconRoot, "BulletImage_BG_2"),
            [0.25, 0.55, 1.0], "shadow-bg-2");
        attachWidgetGizmo(UE, findNamedWidget(shadowIconRoot, "BulletImage_RatioBar")
            || weaponUI.BulletImage_RatioBar,
            [1.0, 0.45, 0.15], "shadow-ratio-bar");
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
    // 4 = SelfHitTestInvisible：调试框不能挡住鼠标点击。
    const visibility = show ? 4 : 1;
    for (const entry of entries) {
        if (entry.kind === "appearance-text") {
            // 外观文本框跟随共享调试开关，不跟 HUD 的 F8 状态。
            continue;
        }
        try {
            entry.widget.SetVisibility(visibility);
        }
        catch (_) {
            // ignore
        }
    }
}

function applyAppearanceDebugVisibility() {
    const on = !!globalThis.pbzAppearanceDebug;
    for (const entry of appearanceEntries) {
        try {
            // 4 = SelfHitTestInvisible
            entry.widget.SetVisibility(on ? 4 : 1);
        }
        catch (_) {
            // ignore
        }
    }
}

// 给外观页的调试目标挂框：自动选能包住它的 Overlay，并标记为 appearance-debug。
function attachAppearanceGizmo(widget, color, label, root) {
    if (!widget) {
        return false;
    }
    const UE = require("ue");
    let canvas = null;
    try {
        const rect = geometryRectOf(widget);
        if (rect) {
            const entry = pickContainingOverlay(ancestorOverlays(widget, root), [rect]);
            if (entry) {
                canvas = entry.widget;
            }
        }
    }
    catch (_) {
        canvas = null;
    }
    const before = entries.length;
    const ok = (canvas && attachAbsoluteGizmo(UE, canvas, widget, color, label))
        || attachWidgetGizmo(UE, widget, color, label);
    if (ok && entries.length > before) {
        const entry = entries[entries.length - 1];
        entry.kind = "appearance-text";
        appearanceEntries.push(entry);
        try {
            entry.widget.SetVisibility(globalThis.pbzAppearanceDebug ? 4 : 1);
        }
        catch (_) {
            // ignore
        }
        return true;
    }
    return false;
}

function setVisible(next) {
    visible = next;
    applyVisibility(visible);
    log(visible ? "shown" : "hidden");
}

function toggle() {
    setVisible(!visible);
}

function probeWidgetClassName(UE, path) {
    try {
        const cls = UE.Class.Load(path);
        return cls || null;
    }
    catch (_) {
        return null;
    }
}

// 一次性探测：找角色/外观页对应的游戏 JS UI 模块。
const UI_MODULE_CANDIDATES = [
    "UI/Widget/Map",
    "UI/Widget/Character",
    "UI/Widget/CharacterV5",
    "UI/Widget/CharacterV4",
    "UI/Widget/Character_V4",
    "UI/Widget/WB_CharacterV5",
    "UI/Widget/Appearance",
    "UI/Widget/AppearanceV2",
    "UI/Widget/AppearanceMixin",
    "UI/Widget/System/Appearance",
    "UI/Widget/System/CharacterV5",
    "UI/Widget/System/CharacterInterface",
    "UI/Widget/CharacterMixin",
    "UI/Widget/CharacterPanel",
    "UI/Widget/CharacterV5Interface",
    "UI/Widget/OverlayTabList",
    "UI/Widget/TabList",
    "UI/Widget/SystemMenu",
    "UI/Widget/SystemPanel",
    "UI/Widget/System/SystemMenu",
    "UI/Widget/SystemTab",
    "UI/Widget/TabButton",
    "UI/Widget/TabBar",
    "UI/Widget/W_Appearance_V2",
    "UI/Widget/CharacterInterface",
    "UI/Widget/Character/CharacterInterface",
    "UI/Widget/System",
    "UI/Widget/System/Character",
    "UI/Widget/SystemMenu",
    "UI/Widget/PlayerInfo",
    "UI/Widget/PlayerStatus",
    "Library/UIHelper",
];

function probeGameUiModules() {
    for (const path of UI_MODULE_CANDIDATES) {
        try {
            const mod = require(path);
            let keys = [];
            try {
                keys = Object.keys(mod || {});
            }
            catch (_) {
                keys = [];
            }
            let methods = [];
            try {
                if (mod && mod.prototype) {
                    methods = Object.keys(mod.prototype)
                        .filter((k) => /Key|Focus|Construct|Open|Close|Tick|Activat/i.test(k))
                        .slice(0, 20);
                }
            }
            catch (_) {
                methods = [];
            }
            log("ui-module " + path + " keys=[" + keys.join(",") + "]"
                + " proto=[" + methods.join(",") + "]");
            // 模块导出的是类时，把它的原型方法也列出来。
            for (const key of keys) {
                let value = null;
                try {
                    value = mod[key];
                }
                catch (_) {
                    value = null;
                }
                if (typeof value !== "function") {
                    continue;
                }
                let names = [];
                try {
                    names = Object.getOwnPropertyNames(value.prototype || {});
                }
                catch (_) {
                    names = [];
                }
                const wanted = [
                    "Construct", "Destruct", "BP_InitWidget", "BP_FirstInitWidget",
                    "BackInput", "OnPreviewKeyDown", "OnKeyDown", "OnKeyUp", "Tick",
                    "SetFocus", "OnActivated", "OnDeactivated", "Refresh",
                    "FinishCurrentWidget", "InitAppearance",
                ];
                const present = wanted.filter((name) => names.indexOf(name) >= 0);
                log("ui-class " + path + "." + key + " present=[" + present.join(",")
                    + "] count=" + names.length);
                for (let i = 0; i < names.length; i += 12) {
                    log("ui-class " + path + "." + key + " names[" + i + "]="
                        + names.slice(i, i + 12).join(","));
                }
                let base = null;
                try {
                    base = Object.getPrototypeOf(value.prototype);
                }
                catch (_) {
                    base = null;
                }
                const chain = [];
                for (let depth = 0; depth < 5 && base; depth++) {
                    let baseName = "?";
                    try {
                        baseName = base.constructor ? base.constructor.name : "?";
                    }
                    catch (_) {
                        baseName = "?";
                    }
                    const baseMethods = Object.getOwnPropertyNames(base)
                        .filter((name) => /Key|Input|Focus|Init|Tick|Construct|Destruct/i.test(name));
                    chain.push(baseName + "{" + baseMethods.join(",") + "}");
                    try {
                        base = Object.getPrototypeOf(base);
                    }
                    catch (_) {
                        base = null;
                    }
                }
                log("ui-class " + path + "." + key + " chain=" + chain.join(" <- "));
            }
        }
        catch (e) {
            log("ui-module " + path + " ERR " + e);
        }
    }
}

function probeCharacterWidgets() {
    try {
        const UE = require("ue");
        const puerts = require("puerts");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            log("probe: no player controller");
            return;
        }
        const classes = [
            ["WB_CharacterV5", "/Game/PBZContent/UI/UINew/System/Character/WB_CharacterV5.WB_CharacterV5_C"],
            ["WB_Character_V4", "/Game/PBZContent/UI/UINew/System/Character/WB_Character_V4.WB_Character_V4_C"],
            ["W_Appearance_V2", "/Game/PBZContent/UI/UINew/System/Character/W_Appearance_V2.W_Appearance_V2_C"],
        ];
        for (const [label, path] of classes) {
            const cls = probeWidgetClassName(UE, path);
            if (!cls) {
                log("probe " + label + ": class=null");
                continue;
            }
            try {
                const found = puerts.$ref(null);
                UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, found, cls, false);
                const arr = puerts.$unref(found);
                const count = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
                log("probe " + label + ": count=" + count);
                for (let i = 0; i < count; i++) {
                    const widget = arr.Get(i);
                    dumpWeaponTreeNode("probe:" + label + "[" + i + "]", widget, 8);
                }
            }
            catch (error) {
                log("probe " + label + " failed: " + error);
            }
        }
        log("probe done");
    }
    catch (error) {
        log("probe failed: " + error);
    }
}

function widgetStateSignature(root) {
    if (!root) {
        return "null";
    }
    const parts = [];
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < 100) {
        const widget = queue.shift();
        if (!widget) {
            continue;
        }
        count++;
        let vis = "?";
        let op = "?";
        try {
            vis = widget.GetVisibility();
        }
        catch (_) {
            // ignore
        }
        try {
            op = widget.GetRenderOpacity();
        }
        catch (_) {
            // ignore
        }
        parts.push(anchors.describeWidget(widget) + ":" + vis + ":" + op);
        try {
            for (const child of widgetChildren(widget)) {
                queue.push(child);
            }
        }
        catch (_) {
            // ignore
        }
    }
    return parts.join("|");
}

// ---- 外观页描述文本探针 --------------------------------------------------
// 角色 > 外观页右侧的 "外观/标题/描述" 都在 W_UnifiedTextDescription 子树里。
// 这些文本多数是运行时创建的 UMG 文本控件；这里把它们枚举出来并挂调试框。

const APPEARANCE_TEXT_CLASS_RE = /(TextBlock|RichText|PBZCommonLoc|W_DisplayPBZItemDetailText|DynamicEntryBox)/;

function readWidgetText(widget) {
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
        if (typeof widget.GetContentText === "function") {
            push(widget.GetContentText());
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
    try {
        if (typeof widget.GetSynchronizedText === "function") {
            push(widget.GetSynchronizedText());
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (widget.LocText) {
            push(widget.LocText);
        }
    }
    catch (_) {
        // ignore
    }
    return parts.join(" / ");
}

function isWidgetChainVisible(widget) {
    let current = widget;
    for (let i = 0; i < 12 && current; i++) {
        let vis = null;
        try {
            vis = Number(current.GetVisibility());
        }
        catch (_) {
            return false;
        }
        // ESlateVisibility: Collapsed=1, Hidden=2
        if (vis === 1 || vis === 2) {
            return false;
        }
        current = safeParent(current);
    }
    return true;
}

function collectAppearanceTextWidgets(root) {
    const out = [];
    const seen = {};
    if (!root) {
        return out;
    }
    const queue = [{ widget: root, depth: 0 }];
    let count = 0;
    while (queue.length > 0 && count < 1200) {
        const item = queue.shift();
        if (!item || !item.widget) {
            continue;
        }
        count++;
        const widget = item.widget;
        const cls = safeClassOf(widget);
        let size = null;
        try {
            const s = widget.GetDesiredSize();
            size = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            size = null;
        }
        let vis = "?";
        try {
            vis = Number(widget.GetVisibility());
        }
        catch (_) {
            // ignore
        }
        const include = item.depth === 0 || APPEARANCE_TEXT_CLASS_RE.test(cls);
        if (include) {
            const name = safeNameOf(widget);
            const text = readWidgetText(widget);
            const key = name + "@" + (size ? size.x + "x" + size.y : "?") + "#" + text;
            if (!seen[key]) {
                seen[key] = true;
                out.push({
                    widget,
                    cls,
                    name,
                    depth: item.depth,
                    size,
                    vis,
                    text,
                });
            }
        }
        if (item.depth < 20) {
            for (const child of widgetChildren(widget)) {
                queue.push({ widget: child, depth: item.depth + 1 });
            }
        }
    }
    return out;
}

// 直接按字段名探测外观描述面板里的关键文本，避免只靠类名匹配漏掉正文。
function probeDescriptionFields(descriptionRoot) {
    if (!descriptionRoot) {
        return;
    }
    const fields = [
        "ItemTypeText", "ItemSubHeadText", "ItemNameText", "ItemLevelText",
        "MemoryFlowerLineText", "MemoryFlowerDialogue",
        "DetailText", "DetailTextSwitcher",
        "NoneNameText", "NoneDescText", "NoneTypeText",
        "TopBox", "FirstBox", "MiddleBox", "BottomBox",
        "FlowerLinesBox", "FlowerLineRows", "PBZScrollBox", "PbzScrollBox",
    ];
    for (const field of fields) {
        let widget = null;
        try {
            widget = descriptionRoot[field] || null;
        }
        catch (_) {
            widget = null;
        }
        if (!widget) {
            continue;
        }
        const rect = geometryRectOf(widget);
        log("appearance field " + field + " -> " + safeClassOf(widget)
            + ":" + safeNameOf(widget)
            + " size=" + (rect ? rect.w.toFixed(1) + "x" + rect.h.toFixed(1)
                : (function () {
                    try {
                        const s = widget.GetDesiredSize();
                        return Number(s.X) + "x" + Number(s.Y);
                    }
                    catch (_) {
                        return "?";
                    }
                })())
            + " abs=" + (rect ? rect.x.toFixed(1) + "," + rect.y.toFixed(1) : "?")
            + " text=\"" + readWidgetText(widget) + "\"");
    }
    // 标题 "外观" 的实际字体/颜色，供嵌入面板对齐。
    try {
        const typeText = descriptionRoot.ItemTypeText;
        if (typeText) {
            const font = typeText.Font;
            let fontName = "?";
            try {
                fontName = font && font.FontObject ? font.FontObject.GetName() : "?";
            }
            catch (_) {
                fontName = "?";
            }
            const color = typeText.ColorAndOpacity;
            const saved = typeText.SavedColorAndOpacity;
            const c = color && color.SpecifiedColor;
            const s = saved && saved.SpecifiedColor;
            log("appearance style ItemTypeText font.size=" + (font ? font.Size : "?")
                + " typeface=" + (font ? font.TypefaceFontName : "?")
                + " fontObject=" + fontName
                + " color=" + (c ? [c.R, c.G, c.B, c.A].join(",") : "?")
                + " savedColor=" + (s ? [s.R, s.G, s.B, s.A].join(",") : "?")
                + " useCustomColor=" + typeText.bUseCustomColor);
        }
    }
    catch (error) {
        log("appearance style probe failed: " + error);
    }
    probeThinLines(descriptionRoot);
}

function brushInfo(brush) {
    if (!brush) {
        return "null";
    }
    let tex = "?";
    try {
        tex = brush.ResourceObject ? brush.ResourceObject.GetName() : "none";
    }
    catch (_) {
        tex = "?";
    }
    let tint = "?";
    try {
        const c = brush.TintColor.SpecifiedColor;
        tint = [c.R, c.G, c.B, c.A].join(",");
    }
    catch (_) {
        tint = "?";
    }
    let margin = "?";
    try {
        const m = brush.Margin;
        margin = [m.Left, m.Top, m.Right, m.Bottom].join(",");
    }
    catch (_) {
        margin = "?";
    }
    let imageSize = "?";
    try {
        const s = brush.ImageSize;
        imageSize = s.X + "x" + s.Y;
    }
    catch (_) {
        imageSize = "?";
    }
    return "drawAs=" + brush.DrawAs + " tex=" + tex + " tint=" + tint
        + " margin=" + margin + " imageSize=" + imageSize;
}

function widgetBrushInfo(widget) {
    try {
        if (widget.Brush) {
            return "Image " + brushInfo(widget.Brush);
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (typeof widget.GetBrush === "function") {
            return "Image " + brushInfo(widget.GetBrush());
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (widget.Background) {
            return "Border " + brushInfo(widget.Background);
        }
    }
    catch (_) {
        // ignore
    }
    return "no-brush";
}

// 找描述面板里的细线控件（Image/Border，宽、矮），打印画刷与位置。
function probeThinLines(descriptionRoot) {
    if (!descriptionRoot) {
        return;
    }
    const queue = [{ widget: descriptionRoot, depth: 0 }];
    let count = 0;
    while (queue.length > 0 && count < 1200) {
        const item = queue.shift();
        if (!item || !item.widget) {
            continue;
        }
        count++;
        const widget = item.widget;
        const cls = safeClassOf(widget);
        if (cls.indexOf("Image") >= 0 || cls.indexOf("Border") >= 0) {
            let size = null;
            try {
                const s = widget.GetDesiredSize();
                size = { x: Number(s.X), y: Number(s.Y) };
            }
            catch (_) {
                size = null;
            }
            if (size && size.x >= 100 && size.y <= 8) {
                const rect = geometryRectOf(widget);
                log("appearance line d" + item.depth + " " + cls + ":" + safeNameOf(widget)
                    + " size=" + size.x + "x" + size.y
                    + " abs=" + (rect ? rect.x.toFixed(1) + "," + rect.y.toFixed(1)
                        + " " + rect.w.toFixed(1) + "x" + rect.h.toFixed(1) : "?")
                    + " " + widgetBrushInfo(widget));
            }
        }
        if (item.depth < 20) {
            for (const child of widgetChildren(widget)) {
                queue.push({ widget: child, depth: item.depth + 1 });
            }
        }
    }
}

function logProtoProbe(label, obj) {
    if (!obj) {
        log(label + ": null");
        return;
    }
    const names = ["OnPreviewKeyDown", "OnKeyDown", "OnKeyUp", "Tick",
        "BP_InitWidget", "BP_FirstInitWidget", "BackInput", "SetFocus",
        "HasAnyUserFocus", "ChangeInputMethod", "ChangeInputBar",
        "BindKeyDelegate", "ListenForInputAction", "Construct", "Destruct"];
    const present = [];
    for (const name of names) {
        try {
            if (typeof obj[name] === "function") {
                present.push(name);
            }
        }
        catch (_) {
            // ignore
        }
    }
    log(label + " methods=[" + present.join(",") + "]");
    try {
        let proto = Object.getPrototypeOf(obj);
        for (let depth = 0; depth < 8 && proto && proto !== Object.prototype; depth++) {
            let name = "?";
            try {
                name = proto.constructor ? proto.constructor.name : "?";
            }
            catch (_) {
                name = "?";
            }
            let own = [];
            try {
                own = Object.getOwnPropertyNames(proto)
                    .filter((k) => /Key|Input|Focus|Tick|Init|Destruct|Activate|Open|Close|Unified|Back|Tab/i.test(k));
            }
            catch (_) {
                own = [];
            }
            let hasPreview = "?";
            try {
                hasPreview = typeof proto.OnPreviewKeyDown;
            }
            catch (_) {
                hasPreview = "?";
            }
            log(label + " proto d" + depth + " name=" + name
                + " hasPreview=" + hasPreview + " own=[" + own.join(",") + "]");
            try {
                proto = Object.getPrototypeOf(proto);
            }
            catch (_) {
                proto = null;
            }
        }
    }
    catch (error) {
        log(label + " proto failed: " + error);
    }
}

// 找底部操作提示（T 隐藏头饰 / ESC 返回）这类控件的类型与结构。
function probeActionHints(root) {
    if (!root) {
        return;
    }
    const queue = [{ widget: root, depth: 0 }];
    let count = 0;
    let matched = 0;
    while (queue.length > 0 && count < 3000 && matched < 60) {
        const item = queue.shift();
        if (!item || !item.widget) {
            continue;
        }
        count++;
        const widget = item.widget;
        const cls = safeClassOf(widget);
        let text = "";
        try {
            text = readWidgetText(widget);
        }
        catch (_) {
            text = "";
        }
        const isClass = /ActionWidget|InputAction|ActionHint|KeyHint|Shortcut|InputHint/i.test(cls);
        const isText = text.indexOf("隐藏") >= 0 || text.indexOf("返回") >= 0
            || text.indexOf("Hide") >= 0 || text.indexOf("Back") >= 0;
        if (isClass || isText) {
            matched++;
            let size = "?";
            try {
                const s = widget.GetDesiredSize();
                size = Number(s.X) + "x" + Number(s.Y);
            }
            catch (_) {
                // ignore
            }
            const rect = geometryRectOf(widget);
            log("action-hint d" + item.depth + " " + cls + ":" + safeNameOf(widget)
                + " size=" + size
                + " abs=" + (rect ? rect.x.toFixed(1) + "," + rect.y.toFixed(1)
                    + " " + rect.w.toFixed(1) + "x" + rect.h.toFixed(1) : "?")
                + (text ? " text=\"" + text + "\"" : ""));
            const chain = [];
            let current = widget;
            for (let i = 0; i < 6 && current; i++) {
                chain.push(safeClassOf(current) + ":" + safeNameOf(current));
                try {
                    current = current.GetParent();
                }
                catch (_) {
                    current = null;
                }
            }
            log("action-hint chain=" + chain.join(" <- "));
            if (isText && false) {
                attachAppearanceGizmo(widget, [0.2, 0.9, 1.0],
                    "hint-text:" + safeNameOf(widget), root);
                let container = widget;
                for (let i = 0; i < 5 && container; i++) {
                    const parentClass = safeClassOf(container);
                    if (parentClass.indexOf("HorizontalBox") >= 0
                        || parentClass.indexOf("SizeBox") >= 0) {
                        break;
                    }
                    try {
                        container = container.GetParent();
                    }
                    catch (_) {
                        container = null;
                    }
                }
                if (container) {
                    attachAppearanceGizmo(container, [1.0, 0.9, 0.2],
                        "hint-box:" + safeNameOf(container), root);
                    let keyWidget = null;
                    const inner = [container];
                    let innerCount = 0;
                    while (inner.length > 0 && innerCount < 200 && !keyWidget) {
                        const candidate = inner.shift();
                        innerCount++;
                        if (!candidate) {
                            continue;
                        }
                        if (safeClassOf(candidate).indexOf("InputActionWidget") >= 0) {
                            keyWidget = candidate;
                            break;
                        }
                        for (const child of widgetChildren(candidate)) {
                            inner.push(child);
                        }
                    }
                    if (keyWidget) {
                        attachAppearanceGizmo(keyWidget, [0.3, 1.0, 0.5],
                            "hint-key:" + safeNameOf(keyWidget), root);
                    }
                }
            }
        }
        if (item.depth < 16) {
            for (const child of widgetChildren(widget)) {
                queue.push({ widget: child, depth: item.depth + 1 });
            }
        }
    }
    log("action-hint probe done nodes=" + count + " matched=" + matched);
    probeAllInputActionWidgets(root);
    probeActionBarCandidates();
}

// 全玩家 UI 扫 InputActionWidget_C 实例（底部 T/ESC 提示可能不在角色子树里）。
function probeAllInputActionWidgets(root) {
    try {
        let cls = null;
        const queue = [root];
        let count = 0;
        while (queue.length > 0 && count < 2000 && !cls) {
            const widget = queue.shift();
            if (!widget) {
                continue;
            }
            count++;
            if (safeClassOf(widget).indexOf("InputActionWidget") >= 0) {
                try {
                    cls = widget.GetClass();
                }
                catch (_) {
                    cls = null;
                }
            }
            for (const child of widgetChildren(widget)) {
                queue.push(child);
            }
        }
        if (!cls) {
            log("input-action-widgets: class not found in character tree");
            return;
        }
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const total = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        log("input-action-widgets count=" + total);
        for (let i = 0; i < total; i++) {
            const widget = arr.Get(i);
            if (!widget) {
                continue;
            }
            let size = "?";
            try {
                const s = widget.GetDesiredSize();
                size = Number(s.X) + "x" + Number(s.Y);
            }
            catch (_) {
                // ignore
            }
            const chain = [];
            let current = widget;
            for (let d = 0; d < 5 && current; d++) {
                chain.push(safeClassOf(current) + ":" + safeNameOf(current));
                try {
                    current = current.GetParent();
                }
                catch (_) {
                    current = null;
                }
            }
            let texts = [];
            try {
                const parent = widget.GetParent();
                if (parent) {
                    const q2 = [parent];
                    let n2 = 0;
                    while (q2.length > 0 && n2 < 80) {
                        const item = q2.shift();
                        n2++;
                        const text = readWidgetText(item);
                        if (text) {
                            texts.push(text);
                        }
                        for (const child of widgetChildren(item)) {
                            q2.push(child);
                        }
                    }
                }
            }
            catch (_) {
                texts = [];
            }
            log("input-action-widget[" + i + "] " + anchors.describeWidget(widget)
                + " size=" + size + " chain=" + chain.join(" <- ")
                + " texts=" + texts.slice(0, 6).join("|"));
            try {
                const s = widget.GetDesiredSize();
                if (Number(s.X) > 0 && Number(s.Y) > 0) {
                    attachAppearanceGizmo(widget, [0.3, 1.0, 0.5],
                        "hint-key:" + safeNameOf(widget), root);
                    const parent = widget.GetParent();
                    if (parent) {
                        attachAppearanceGizmo(parent, [1.0, 0.9, 0.2],
                            "hint-box:" + safeNameOf(parent), root);
                        const q3 = [parent];
                        let n3 = 0;
                        while (q3.length > 0 && n3 < 120) {
                            const item = q3.shift();
                            n3++;
                            const text = readWidgetText(item);
                            if (text && (text.indexOf("隐藏") >= 0 || text.indexOf("返回") >= 0)) {
                                attachAppearanceGizmo(item, [0.2, 0.9, 1.0],
                                    "hint-text:" + safeNameOf(item), root);
                            }
                            for (const child of widgetChildren(item)) {
                                q3.push(child);
                            }
                        }
                    }
                }
            }
            catch (_) {
                // ignore
            }
        }
    }
    catch (error) {
        log("input-action-widgets failed: " + error);
    }
}

// 扫所有 UserWidget 根，找底部的 CommonBoundActionBar / 操作提示。
function probeActionBarCandidates() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.UserWidget.StaticClass();
        if (!pc || !cls) {
            return;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const total = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        log("actionbar-candidates userwidgets=" + total);
        let scanned = 0;
        for (let i = 0; i < total && scanned < 200; i++) {
            const widget = arr.Get(i);
            if (!widget) {
                continue;
            }
            const name = safeClassOf(widget);
            if (!/System|Action|Menu|HUD|Character|Panel|Root|Layer/i.test(name)) {
                continue;
            }
            if (/InteractionUI/i.test(name)) {
                continue;
            }
            let sizeX = 0;
            let sizeY = 0;
            try {
                const s = widget.GetDesiredSize();
                sizeX = Number(s.X);
                sizeY = Number(s.Y);
            }
            catch (_) {
                sizeX = 0;
                sizeY = 0;
            }
            if (!(sizeX > 0) || !(sizeY > 0)) {
                continue;
            }
            scanned++;
            const size = sizeX + "x" + sizeY;
            log("actionbar-root[" + i + "] " + name + ":" + safeNameOf(widget)
                + " size=" + size);
            scanActionBarTree(widget, name);
        }
        // 尺寸为 0 但可能是系统菜单根的目标，单独扫。
        for (let i = 0; i < total; i++) {
            const widget = arr.Get(i);
            if (!widget) {
                continue;
            }
            const name = safeClassOf(widget);
            if (/GameRootContent|OverLayerOut|SystemPanel|SystemMenu/i.test(name)) {
                log("actionbar-special[" + i + "] " + name + ":" + safeNameOf(widget));
                scanActionBarTree(widget, name);
            }
        }
        probeVisibleUserWidgets();
    }
    catch (error) {
        log("actionbar-candidates failed: " + error);
    }
}

function probeVisibleUserWidgets() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.UserWidget.StaticClass();
        if (!pc || !cls) {
            return;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const total = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        log("uw-visible-total=" + total);
        let logged = 0;
        for (let i = 0; i < total && logged < 80; i++) {
            const widget = arr.Get(i);
            if (!widget) {
                continue;
            }
            let vis = 1;
            try {
                vis = Number(widget.GetVisibility());
            }
            catch (_) {
                vis = 1;
            }
            if (vis === 1) {
                continue;
            }
            const name = safeClassOf(widget);
            if (!/System|Menu|Action|Character|Panel|Root|Layer|HUD|Overlay|Tips/i.test(name)) {
                continue;
            }
            let size = "?";
            try {
                const s = widget.GetDesiredSize();
                size = Number(s.X) + "x" + Number(s.Y);
            }
            catch (_) {
                // ignore
            }
            logged++;
            log("uw-visible[" + i + "] " + name + ":" + safeNameOf(widget)
                + " size=" + size + " vis=" + vis);
        }
    }
    catch (error) {
        log("uw-visible failed: " + error);
    }
}

function walkEquipmentTree(root, visit, limit) {
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < (limit || 2000)) {
        const widget = queue.shift();
        if (!widget) {
            continue;
        }
        count++;
        if (visit(widget) === false) {
            return;
        }
        for (const child of widgetChildren(widget)) {
            queue.push(child);
        }
    }
}

function probeEquipmentDescription(desc, root) {
    if (!desc) {
        return;
    }
    log("equipment desc=" + anchors.describeWidget(desc));
    const fields = [
        "ItemTypeText", "ItemNameText", "ItemSubHeadText", "ItemLevelText",
        "SimpleDesc", "SelectedNameText", "DetailText",
        "W_WeaponDetailList", "W_WeaponBuffText", "W_Upgrade_NeedItemPanel",
        "ItemIcon", "CommonLazyImage", "IconImageSizeBox",
    ];
    for (const field of fields) {
        let widget = null;
        try {
            widget = desc[field] || null;
        }
        catch (_) {
            widget = null;
        }
        if (!widget) {
            continue;
        }
        let size = "?";
        try {
            const s = widget.GetDesiredSize();
            size = Number(s.X) + "x" + Number(s.Y);
        }
        catch (_) {
            // ignore
        }
        log("equipment field " + field + " -> " + safeClassOf(widget) + ":"
            + safeNameOf(widget) + " size=" + size
            + " text=\"" + readWidgetText(widget) + "\"");
        attachAppearanceGizmo(widget, [1.0, 0.6, 0.1],
            "equip-field:" + field, root);
    }
    walkEquipmentTree(desc, (widget) => {
        const cls = safeClassOf(widget);
        if (!/TextBlock|RichText|PBZCommonLoc|WeaponDetail|WeaponBuff/i.test(cls)) {
            return true;
        }
        let size = null;
        try {
            const s = widget.GetDesiredSize();
            size = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            size = null;
        }
        if (!size || !(size.x > 0) || !(size.y > 0)) {
            return true;
        }
        log("equipment text " + cls + ":" + safeNameOf(widget)
            + " size=" + size.x + "x" + size.y
            + " text=\"" + readWidgetText(widget) + "\"");
        attachAppearanceGizmo(widget, [0.2, 0.9, 1.0],
            "equip-text:" + cls + ":" + safeNameOf(widget), root);
        return true;
    }, 1600);
}

function probeEquipmentPage(root) {
    try {
        log("equipment probe: root=" + anchors.describeWidget(root));
        let desc = null;
        try {
            desc = root.W_UnifiedTextDescription_Weapon || null;
        }
        catch (_) {
            desc = null;
        }
        if (!desc) {
            desc = findWidgetByClass(root, "W_UnifiedTextDescription_Weapon", 3000);
        }
        if (!desc) {
            desc = findWidgetByClass(root, "W_UnifiedTextDescription", 3000);
        }
        if (!desc) {
            log("equipment desc not found; retry " + equipmentDescRetries);
            if (equipmentDescRetries < 8) {
                equipmentDescRetries++;
                setTimeout(() => probeEquipmentPage(root), 500);
            }
            return false;
        }
        equipmentDescRetries = 0;
        probeEquipmentDescription(desc, root);
        let slotCount = 0;
        const classes = {};
        walkEquipmentTree(root, (widget) => {
            const cls = safeClassOf(widget);
            classes[cls] = (classes[cls] || 0) + 1;
            if (!/W_ButtonBase_|UniformGridPanel|W_SystemPanel/i.test(cls)) {
                return true;
            }
            let size = null;
            try {
                const s = widget.GetDesiredSize();
                size = { x: Number(s.X), y: Number(s.Y) };
            }
            catch (_) {
                size = null;
            }
            if (!size || !(size.x > 0) || !(size.y > 0)) {
                return true;
            }
            let parentClass = "?";
            try {
                parentClass = safeClassOf(widget.GetParent());
            }
            catch (_) {
                parentClass = "?";
            }
            const rect = geometryRectOf(widget);
            log("equipment widget " + cls + ":" + safeNameOf(widget)
                + " size=" + size.x + "x" + size.y
                + " parent=" + parentClass
                + " abs=" + (rect ? rect.x.toFixed(1) + "," + rect.y.toFixed(1)
                    + " " + rect.w.toFixed(1) + "x" + rect.h.toFixed(1) : "?"));
            if (/W_ButtonBase_/i.test(cls)) {
                slotCount++;
                const widgetName = safeNameOf(widget);
                let color = [0.35, 1.0, 0.55];
                if (/Current/i.test(widgetName)) {
                    color = [0.2, 1.0, 0.4];
                }
                else if (/Other/i.test(widgetName)) {
                    color = [1.0, 0.6, 0.1];
                }
                else if (/Medicine/i.test(widgetName)) {
                    color = [0.2, 0.7, 1.0];
                }
                else if (/Accessory/i.test(cls)) {
                    color = [1.0, 0.9, 0.2];
                }
                attachAppearanceGizmo(widget, color,
                    "equip-slot:" + cls + ":" + safeNameOf(widget), root);
            }
            return true;
        }, 2600);
        log("equipment probe: slots=" + slotCount);
        log("equipment probe classes=" + Object.keys(classes).join(","));
        return true;
    }
    catch (error) {
        log("equipment probe failed: " + error);
        return false;
    }
}

function attachEquipmentSlots(root) {
    if (!root) {
        return;
    }
    walkEquipmentTree(root, (widget) => {
        const cls = safeClassOf(widget);
        if (!/W_ButtonBase_/i.test(cls)) {
            return true;
        }
        let size = null;
        try {
            const s = widget.GetDesiredSize();
            size = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            size = null;
        }
        if (!size || !(size.x > 0) || !(size.y > 0)) {
            return true;
        }
        const name = safeNameOf(widget);
        let color = [0.35, 1.0, 0.55];
        if (/Current/i.test(name)) {
            color = [0.2, 1.0, 0.4];
        }
        else if (/Other/i.test(name)) {
            color = [1.0, 0.6, 0.1];
        }
        else if (/Medicine/i.test(name)) {
            color = [0.2, 0.7, 1.0];
        }
        else if (/Accessory/i.test(cls)) {
            color = [1.0, 0.9, 0.2];
        }
        attachAppearanceGizmo(widget, color, "equip-slot:" + cls + ":" + name, root);
        return true;
    }, 2600);
}

// 只给底部操作条的 WB_TriggerBoundButton_C 挂框，避免大量扫描日志。
function probeActionBarButtons() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.Class.Load(
            "/Game/PBZContent/UI/UINew/System/W_Systembase.W_Systembase_C");
        if (!pc || !cls) {
            return;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const total = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        const seen = {};
        for (let i = 0; i < total; i++) {
            const base = arr.Get(i);
            if (!base) {
                continue;
            }
            walkEquipmentTree(base, (widget) => {
                const widgetClass = safeClassOf(widget);
                if (widgetClass.indexOf("WB_TriggerBoundButton") < 0) {
                    return true;
                }
                let size = null;
                try {
                    const s = widget.GetDesiredSize();
                    size = { x: Number(s.X), y: Number(s.Y) };
                }
                catch (_) {
                    size = null;
                }
                if (!size || !(size.x > 0) || !(size.y > 0)) {
                    return true;
                }
                const key = safeFullNameOf(widget);
                if (seen[key]) {
                    return true;
                }
                seen[key] = true;
                log("actionbar button " + widgetClass + ":" + safeNameOf(widget)
                    + " size=" + size.x + "x" + size.y);
                attachAppearanceGizmo(widget, [0.35, 1.0, 0.55],
                    "actionbar-button:" + widgetClass + ":" + safeNameOf(widget), base);
                return true;
            }, 1200);
        }
        log("actionbar buttons: count=" + Object.keys(seen).length);
    }
    catch (error) {
        log("actionbar buttons failed: " + error);
    }
}

function scanActionBarTree(root, label) {
    const queue = [{ widget: root, depth: 0 }];
    let count = 0;
    let matches = 0;
    while (queue.length > 0 && count < 900 && matches < 24) {
        const item = queue.shift();
        if (!item || !item.widget) {
            continue;
        }
        count++;
        const widget = item.widget;
        const cls = safeClassOf(widget);
        let text = "";
        try {
            text = readWidgetText(widget);
        }
        catch (_) {
            text = "";
        }
        const rect = geometryRectOf(widget);
        const isBottomRight = !!rect && rect.x > 3000 && rect.y > 900
            && rect.w > 0 && rect.h > 0;
        const isMatch = /ActionBar|ActionWidget|InputAction|BoundAction/i.test(cls)
            || isBottomRight
            || text.indexOf("隐藏") >= 0 || text.indexOf("返回") >= 0;
        if (isMatch) {
            matches++;
            let size = "?";
            try {
                const s = widget.GetDesiredSize();
                size = Number(s.X) + "x" + Number(s.Y);
            }
            catch (_) {
                // ignore
            }
            log((isBottomRight ? "actionbar-bottomright root=" : "actionbar-match root=")
                + label + " d" + item.depth + " "
                + cls + ":" + safeNameOf(widget) + " size=" + size
                + " abs=" + (rect ? rect.x.toFixed(1) + "," + rect.y.toFixed(1)
                    + " " + rect.w.toFixed(1) + "x" + rect.h.toFixed(1) : "?")
                + (text ? " text=\"" + text + "\"" : ""));
            if (/WB_TriggerBoundButton/i.test(cls)) {
                let target = widget;
                if (size === "0x0") {
                    try {
                        target = widget.GetParent() || widget;
                    }
                    catch (_) {
                        target = widget;
                    }
                }
                attachAppearanceGizmo(target, [0.35, 1.0, 0.55],
                    "actionbar:" + cls + ":" + safeNameOf(widget), root);
            }
        }
        if (item.depth < 14) {
            for (const child of widgetChildren(widget)) {
                queue.push({ widget: child, depth: item.depth + 1 });
            }
        }
    }
    if (matches > 0) {
        log("actionbar-scan root=" + label + " matches=" + matches + " nodes=" + count);
    }
}

// 枚举 UI 输入 action 表，找可复用的行。
function probeUniversalActionsTable() {
    const paths = [
        "/Game/PBZContent/DataTable/UI/DT_PBZUniversalActions.DT_PBZUniversalActions",
        "/Game/PBZContent/DataTable/UI/DT_PBZUniversalAction.DT_PBZUniversalAction",
        "/Game/PBZContent/DataTable/DT_PBZUniversalActions.DT_PBZUniversalActions",
    ];
    const UE = require("ue");
    const puerts = require("puerts");
    for (const path of paths) {
        let table = null;
        try {
            table = UE.DataTable.Load(path);
        }
        catch (_) {
            table = null;
        }
        if (!table) {
            log("universal-actions: " + path + " not found");
            continue;
        }
        log("universal-actions: loaded " + path);
        try {
            log("universal-actions rowStruct="
                + (table.RowStruct ? table.RowStruct.GetName() : "?"));
        }
        catch (_) {
            // ignore
        }
        const namesRef = puerts.$ref(null);
        try {
            UE.DataTableFunctionLibrary.GetDataTableRowNames(table, namesRef);
        }
        catch (error) {
            log("universal-actions row names failed: " + error);
            continue;
        }
        const names = puerts.$unref(namesRef);
        const count = names && names.Num ? Number(names.Num()) : 0;
        log("universal-actions rows=" + count);
        const colsRef = puerts.$ref(null);
        try {
            UE.DataTableFunctionLibrary.GetDataTableColumnNames(table, colsRef);
        }
        catch (_) {
            // ignore
        }
        const cols = puerts.$unref(colsRef);
        const colCount = cols && cols.Num ? Number(cols.Num()) : 0;
        const colNames = [];
        for (let i = 0; i < colCount; i++) {
            colNames.push(cols.Get(i));
        }
        log("universal-actions columns=[" + colNames.join(",") + "]");
        const max = Math.min(count, 5);
        // 先压缩打印每一行的键位，方便找可复用的行。
        try {
            const keyColumn = UE.DataTableFunctionLibrary.GetDataTableColumnAsString(
                table, "KeyboardInputTypeInfo");
            for (let r = 0; r < count; r++) {
                const rowName = names.Get(r);
                let key = "?";
                try {
                    const raw = keyColumn && keyColumn.Num && r < Number(keyColumn.Num())
                        ? keyColumn.Get(r) : "";
                    const match = /Key=([A-Za-z0-9_]+)/.exec(raw);
                    key = match ? match[1] : "?";
                }
                catch (_) {
                    key = "?";
                }
                log("ua-row " + rowName + " key=" + key);
            }
        }
        catch (error) {
            log("universal-actions key column failed: " + error);
        }
        for (let r = 0; r < max; r++) {
            const rowName = names.Get(r);
            const values = [];
            for (const col of colNames) {
                try {
                    const arr = UE.DataTableFunctionLibrary.GetDataTableColumnAsString(table, col);
                    if (arr && arr.Num && r < Number(arr.Num())) {
                        values.push(col + "=" + arr.Get(r));
                    }
                }
                catch (_) {
                    // ignore
                }
            }
            log("universal-actions row[" + r + "] " + rowName + " " + values.join(" "));
        }
        return;
    }
}

function dropAppearanceEntries() {
    for (const entry of appearanceEntries) {
        try {
            // ESlateVisibility.Collapsed = 1
            entry.widget.SetVisibility(1);
        }
        catch (_) {
            // ignore
        }
        try {
            if (entry.host && entry.widget && typeof entry.host.RemoveChild === "function") {
                entry.host.RemoveChild(entry.widget);
            }
        }
        catch (_) {
            // ignore
        }
        try {
            if (entry.widget && typeof entry.widget.RemoveFromParent === "function") {
                entry.widget.RemoveFromParent();
            }
        }
        catch (_) {
            // ignore
        }
    }
    appearanceEntries = [];
    entries = entries.filter((entry) => entry.kind !== "appearance-text");
}

function attachAppearanceTextGizmos(UE, descriptionRoot, appearanceRoot) {
    if (!descriptionRoot) {
        return 0;
    }
    if (!isWidgetChainVisible(appearanceRoot || descriptionRoot)) {
        if (appearanceWasVisible) {
            appearanceWasVisible = false;
            appearanceTextSig = "";
            dropAppearanceEntries();
            log("appearance text: page hidden, dropped gizmos");
        }
        return 0;
    }
    const candidates = collectAppearanceTextWidgets(descriptionRoot);
    const sig = candidates.map((item) => item.name + "@"
        + (item.size ? item.size.x + "x" + item.size.y : "?")
        + "#" + item.text).join("|");
    if (!appearanceWasVisible) {
        appearanceWasVisible = true;
        appearanceTextSig = "";
        dropAppearanceEntries();
    }
    if (sig === appearanceTextSig && appearanceEntries.length > 0) {
        return appearanceEntries.length;
    }
    dropAppearanceEntries();
    probeDescriptionFields(descriptionRoot);
    for (const item of candidates) {
        const text = item.text.length > 48 ? item.text.slice(0, 48) + "..." : item.text;
        log("appearance text d" + item.depth + " " + item.cls + ":" + item.name
            + " size=" + (item.size ? item.size.x + "x" + item.size.y : "?")
            + " vis=" + item.vis + " text=\"" + text + "\"");
    }
    // 先算每个目标的绝对矩形，再选一个能包住它们的祖先 Overlay 当画布，
    // 避免挂到局部 Overlay（如 1024 宽）外面导致框跑到屏幕外。
    const rects = [];
    for (const item of candidates) {
        if (!item.size || !(item.size.x > 0) || !(item.size.y > 0)) {
            continue;
        }
        item.rect = geometryRectOf(item.widget);
        if (item.rect) {
            rects.push(item.rect);
        }
    }
    const overlays = ancestorOverlays(descriptionRoot, appearanceRoot);
    const canvasEntry = pickContainingOverlay(overlays, rects);
    const canvasHost = (canvasEntry && canvasEntry.widget)
        || nearestOverlay(descriptionRoot, 8)
        || ownRootOverlay(descriptionRoot);
    if (canvasEntry) {
        log("appearance canvas=" + anchors.describeWidget(canvasEntry.widget)
            + " abs=" + canvasEntry.rect.x.toFixed(1) + "," + canvasEntry.rect.y.toFixed(1)
            + " absSize=" + canvasEntry.rect.w.toFixed(1) + "x" + canvasEntry.rect.h.toFixed(1)
            + " localSize=" + canvasEntry.rect.localW.toFixed(1) + "x"
            + canvasEntry.rect.localH.toFixed(1));
    }
    for (const item of candidates) {
        if (!item.rect) {
            continue;
        }
        let color = [0.2, 0.9, 1.0];
        if (item.depth === 0) {
            // 整个描述面板外壳用洋红，和正文区分开。
            color = [0.95, 0.30, 0.95];
        }
        else if (/DynamicEntryBox|W_DisplayPBZItemDetailText/.test(item.cls)) {
            color = [1.0, 0.55, 0.1];
        }
        else if (/RichText/.test(item.cls)) {
            color = [0.35, 1.0, 0.55];
        }
        const before = entries.length;
        const label = "appearance-text:" + item.cls + ":" + item.name;
        const ok = attachAbsoluteGizmo(UE, canvasHost, item.widget, color, label)
            || attachWidgetGizmo(UE, item.widget, color, label);
        if (ok) {
            if (entries.length > before) {
                const entry = entries[entries.length - 1];
                entry.kind = "appearance-text";
                appearanceEntries.push(entry);
            }
        }
    }
    appearanceTextSig = sig;
    applyAppearanceDebugVisibility();
    log("appearance text gizmos=" + appearanceEntries.length
        + " candidates=" + candidates.length
        + " appDebug=" + !!globalThis.pbzAppearanceDebug);
    return appearanceEntries.length;
}

function runCharacterProbe(force) {
    try {
        const UE = require("ue");
        const puerts = require("puerts");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return;
        }
        const classes = [
            ["WB_CharacterV5", "/Game/PBZContent/UI/UINew/System/Character/WB_CharacterV5.WB_CharacterV5_C"],
            ["WB_Character_V4", "/Game/PBZContent/UI/UINew/System/Character/WB_Character_V4.WB_Character_V4_C"],
            ["W_Appearance_V2", "/Game/PBZContent/UI/UINew/System/Character/W_Appearance_V2.W_Appearance_V2_C"],
        ];
        let signature = "";
        const found = [];
        for (const [label, path] of classes) {
            const cls = probeWidgetClassName(UE, path);
            if (!cls) {
                signature += label + ":class-missing;";
                continue;
            }
            try {
                const ref = puerts.$ref(null);
                UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
                const arr = puerts.$unref(ref);
                if (!arr || typeof arr.Num !== "function" || arr.Num() === 0) {
                    signature += label + ":0;";
                    continue;
                }
                signature += label + ":" + arr.Num() + ";";
                for (let i = 0; i < arr.Num(); i++) {
                    const widget = arr.Get(i);
                    found.push([label + "[" + i + "]", widget]);
                    signature += label + "[" + i + "]=" + widgetStateSignature(widget) + ";";
                }
            }
            catch (error) {
                signature += label + ":error:" + error + ";";
            }
        }
        if (!force && signature === lastCharacterProbeSignature) {
            return;
        }
        lastCharacterProbeSignature = signature;
        log("character probe changed len=" + signature.length);
        let appearanceActive = false;
        for (const [label, host] of found) {
            if (label.indexOf("WB_CharacterV5") !== 0) {
                continue;
            }
            if (!actionBarButtonsProbed) {
                actionBarButtonsProbed = true;
                probeActionBarButtons();
            }
            let hostSize = null;
            try {
                const s = host.GetDesiredSize();
                hostSize = { x: Number(s.X), y: Number(s.Y) };
            }
            catch (_) {
                hostSize = null;
            }
            if (!hostSize || !(hostSize.x > 0) || !(hostSize.y > 0)
                || !isWidgetChainVisible(host)) {
                continue;
            }
            let switcher = null;
            try {
                switcher = host.WidgetSwitcher_31;
            }
            catch (_) {
                switcher = null;
            }
            let active = null;
            try {
                active = switcher && switcher.GetActiveWidget();
            }
            catch (_) {
                active = null;
            }
            let activeName = active ? safeFullNameOf(active) : "";
            let appearance = null;
            let equipment = null;
            try {
                appearance = host.W_Appearance_V2 || null;
                equipment = host.WB_Character_V4 || null;
            }
            catch (_) {
                appearance = null;
                equipment = null;
            }
            if (!activeName) {
                let appArea = 0;
                let eqArea = 0;
                try {
                    const s = appearance.GetDesiredSize();
                    appArea = Number(s.X) * Number(s.Y);
                }
                catch (_) {
                    appArea = 0;
                }
                try {
                    const s = equipment.GetDesiredSize();
                    eqArea = Number(s.X) * Number(s.Y);
                }
                catch (_) {
                    eqArea = 0;
                }
                if (equipment && eqArea > 0 && eqArea >= appArea) {
                    activeName = safeFullNameOf(equipment);
                }
                else if (appearance && appArea > 0) {
                    activeName = safeFullNameOf(appearance);
                }
            }
            if (appearance && activeName && safeFullNameOf(appearance) === activeName) {
                let description = null;
                try {
                    description = appearance.W_UnifiedTextDescription || null;
                }
                catch (_) {
                    description = null;
                }
                if (!description) {
                    description = findWidgetByClass(
                        appearance, "W_UnifiedTextDescription", 3000);
                }
                if (description && isWidgetChainVisible(appearance)) {
                    attachAppearanceTextGizmos(UE, description, appearance);
                    appearanceActive = true;
                }
            }
            if (equipment && activeName && safeFullNameOf(equipment) === activeName) {
                let weaponDesc = null;
                try {
                    weaponDesc = equipment.W_UnifiedTextDescription_Weapon || null;
                }
                catch (_) {
                    weaponDesc = null;
                }
                if (!weaponDesc) {
                    weaponDesc = findWidgetByClass(
                        equipment, "W_UnifiedTextDescription_Weapon", 3000);
                }
                if (weaponDesc && isWidgetChainVisible(equipment)) {
                    attachAppearanceTextGizmos(UE, weaponDesc, equipment);
                    appearanceActive = true;
                    if (!equipmentProbed) {
                        if (probeEquipmentPage(equipment)) {
                            equipmentProbed = true;
                        }
                    }
                    else {
                        attachEquipmentSlots(equipment);
                    }
                }
            }
        }
        if (!appearanceActive && appearanceWasVisible) {
            appearanceWasVisible = false;
            appearanceTextSig = "";
            dropAppearanceEntries();
            log("appearance text: no visible appearance page, dropped gizmos");
        }
    }
    catch (error) {
        log("character probe watcher failed: " + error);
    }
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
        if (!probeKey) {
            try {
                probeKey = new UE.Key(PROBE_KEY);
                log("probe key: " + PROBE_KEY);
            }
            catch (_) {
                probeKey = null;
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
        if (probeKey) {
            const probeDown = !!pc.IsInputKeyDown(probeKey);
            if (probeDown && !probeWasDown) {
                probeCharacterWidgets();
            }
            probeWasDown = probeDown;
        }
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
    if (characterProbeTimer !== null) {
        clearInterval(characterProbeTimer);
        characterProbeTimer = null;
    }
    try {
        if (globalThis.pbzAppearanceDebugSink) {
            delete globalThis.pbzAppearanceDebugSink;
        }
    }
    catch (_) {
        // ignore
    }
    clearEntries();
    appearanceEntries = [];
    appearanceTextSig = "";
    appearanceWasVisible = false;
    gameInstance = null;
    key = null;
    probeKey = null;
    wasDown = false;
    probeWasDown = false;
    log("stopped");
}

function start() {
    gameInstance = require("puerts").argv.getByName("GameInstance");
    globalThis.pbzAppearanceDebugSink = function (on) {
        globalThis.pbzAppearanceDebug = !!on;
        applyAppearanceDebugVisibility();
    };
    if (!gameInstance) {
        log("no game instance");
    }
    ensureBorders();
    pollTimer = setInterval(poll, POLL_MS);
    retryTimer = setInterval(ensureBorders, RETRY_MS);
    characterProbeTimer = setInterval(runCharacterProbe, 1000);
    log("started");
}

start();

exports.stop = stop;
exports.ready = true;
