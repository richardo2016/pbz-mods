"use strict";
// stat-panel - permanent stat sources HUD, toggled with F7.
//
// Layout convention (measured in game): the HUD content area is a centred
// 3200x1440 (20:9) region; wider screens only add world view, and the game's
// own HUD elements sit about 60 px inside it. The panel uses the same left
// edge. The HUD root is a SafeZone without a CanvasPanel, so the panel is
// added to its root Overlay.
//
// Data: backpack counts (Item_001 black stone, Item_002 amber, fragments).
// Each stone/amber gives +10% (game card text); DA_Inventorydata maps them to
// permanent GameplayEffects, so the bonus follows the held count.

const TAG = "[StatPanel]";
const TOGGLE_KEY = "F7";
const POLL_MS = 60;
const REFRESH_MS = 2000;
const HUB_WIDTH = 3200;
const HUB_HEIGHT = 1440;
const HUB_INSET = 60;
const PANEL_TOP = 180;
const ROW_COLOR = [0.92, 0.90, 0.86];
const DIM_COLOR = [0.65, 0.65, 0.65];

const timers = new Set();
let widget = null;
let viewport = null;
let panelSlot = null;
let panelHost = null;
let rows = [];
let visible = false;
let wasDown = false;
let key = null;
let gameInstance = null;
let hudFont = null;
let hudFontObject = null;

function log(message) {
    try {
        // The loader writes warnings/errors to loader.log; console.log is not captured.
        console.warn(TAG + " " + message);
    }
    catch (_) {
        // logging must never break the mod
    }
}

function later(fn, ms) {
    const id = setTimeout(() => {
        timers.delete(id);
        try {
            fn();
        }
        catch (error) {
            log("timer failed: " + error);
        }
    }, ms);
    timers.add(id);
    return id;
}

function every(fn, ms) {
    const id = setInterval(fn, ms);
    timers.add(id);
    return id;
}

function clearTimers() {
    for (const id of timers) {
        clearTimeout(id);
        clearInterval(id);
    }
    timers.clear();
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

function className(widget) {
    try {
        return widget.GetClass().GetName();
    }
    catch (_) {
        return "?";
    }
}

function childrenOf(widget) {
    const kids = [];
    try {
        if (typeof widget.GetChildrenCount === "function") {
            const count = widget.GetChildrenCount();
            for (let i = 0; i < count; i++) {
                kids.push(widget.GetChildAt(i));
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
    return kids;
}

// The HUD root is a SafeZone; walk the tree to find the root Overlay (or a
// CanvasPanel if a future build switches to one) and a game font.
function scanHud(hud) {
    const result = { canvas: null, rootOverlay: null, font: null };
    const root = hud && hud.WidgetTree && hud.WidgetTree.RootWidget;
    if (!root) {
        return result;
    }
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < 600) {
        const w = queue.shift();
        if (!w) {
            continue;
        }
        count++;
        if (!result.canvas && typeof w.AddChildToCanvas === "function") {
            result.canvas = w;
        }
        if (!result.rootOverlay && typeof w.AddChildToOverlay === "function") {
            result.rootOverlay = w;
        }
        if (!result.font) {
            try {
                const f = w.Font;
                if (f && f.FontObject) {
                    result.font = f;
                }
            }
            catch (_) {
                // not a text widget
            }
        }
        for (const kid of childrenOf(w)) {
            queue.push(kid);
        }
    }
    return result;
}

function loadGameFont(UE) {
    // The map body styles use these fonts (Textstyle_Map1_CN / Map5_CN).
    const paths = [
        "/Game/PBZContent/UI/Fonts/AaGuDianKeBenSong-2_Font.AaGuDianKeBenSong-2_Font",
        "/Game/PBZContent/UI/Fonts/ZH_FZKaiTi_Font.ZH_FZKaiTi_Font",
    ];
    for (const path of paths) {
        try {
            const obj = UE.Object.Load(path);
            if (obj) {
                return obj;
            }
        }
        catch (_) {
            // try the next font
        }
    }
    return null;
}

function fontFor(UE, size) {
    if (hudFontObject) {
        try {
            const f = new UE.SlateFontInfo();
            f.FontObject = hudFontObject;
            f.TypefaceFontName = "Default";
            f.Size = size;
            return f;
        }
        catch (_) {
            // fall through to the scanned font
        }
    }
    if (!hudFont) {
        return null;
    }
    try {
        const f = new UE.SlateFontInfo();
        f.FontObject = hudFont.FontObject;
        f.TypefaceFontName = hudFont.TypefaceFontName;
        f.Size = size;
        return f;
    }
    catch (_) {
        return null;
    }
}

function makeText(UE, parent, content, size, color) {
    const t = UE.NewObject(UE.TextBlock.StaticClass(), parent);
    const font = fontFor(UE, size);
    if (font) {
        try {
            t.SetFont(font);
        }
        catch (_) {
            // keep the default font
        }
    }
    t.SetText(UE.KismetTextLibrary.Conv_StringToText(content));
    if (color) {
        try {
            t.SetColorAndOpacity(new UE.SlateColor(
                new UE.LinearColor(color[0], color[1], color[2], 1),
                UE.ESlateColorStylingMode.UseColor_Specified));
        }
        catch (_) {
            // ignore style failures
        }
    }
    return t;
}

function designLeft(UE) {
    try {
        const size = UE.WidgetLayoutLibrary.GetViewportSize(gameInstance);
        const design = Math.min(size.X, size.Y * (HUB_WIDTH / HUB_HEIGHT));
        return Math.max(0, (size.X - design) / 2) + HUB_INSET;
    }
    catch (_) {
        return HUB_INSET;
    }
}

function readCount(UE, pc, itemID) {
    try {
        const backpack = UE.SubsystemBlueprintLibrary.GetWorldSubsystem(
            pc, UE.PBZBackPackSubsystem.StaticClass());
        if (!backpack) {
            return null;
        }
        return Number(backpack.GetUsePropAmount(itemID));
    }
    catch (_) {
        return null;
    }
}

function refresh() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc || rows.length < 4) {
            return;
        }
        const stone = readCount(UE, pc, "Item_001");
        const amber = readCount(UE, pc, "Item_002");
        const stonePieces = readCount(UE, pc, "Item_Piece_001");
        const amberPieces = readCount(UE, pc, "Item_Piece_002");
        rows[0].SetText(UE.KismetTextLibrary.Conv_StringToText(
            stone === null ? "黑石：读取失败" : "黑石 ×" + stone + "　攻击 / 破防 +" + stone * 10 + "%"));
        rows[1].SetText(UE.KismetTextLibrary.Conv_StringToText(
            amber === null ? "杀气琥珀：读取失败" : "杀气琥珀 ×" + amber + "　杀气上限 +" + amber * 10 + "%"));
        rows[2].SetText(UE.KismetTextLibrary.Conv_StringToText(
            "碎片：黑石 " + (stonePieces === null ? "?" : stonePieces) + "/4　琥珀 " + (amberPieces === null ? "?" : amberPieces) + "/4"));
        rows[3].SetText(UE.KismetTextLibrary.Conv_StringToText(
            "每枚 +10%，按背包持有数量计算，不消耗物品"));
    }
    catch (error) {
        log("refresh failed: " + error);
    }
}

function updatePlacement(UE) {
    if (!panelSlot) {
        return;
    }
    const left = panelHost === "canvas" ? 16 : designLeft(UE);
    const top = panelHost === "canvas" ? 140 : PANEL_TOP;
    try {
        if (panelHost === "canvas" && typeof panelSlot.SetPosition === "function") {
            panelSlot.SetPosition(new UE.Vector2D(left, top));
        }
        else {
            panelSlot.SetPadding(new UE.Margin(left, top, 0, 0));
        }
    }
    catch (_) {
        // optional
    }
}

function createPanel() {
    const UE = require("ue");
    const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
    const border = UE.NewObject(UE.Border.StaticClass(), gameInstance);
    border.SetBrushColor(new UE.LinearColor(0.02, 0.02, 0.02, 0.85));
    border.SetPadding(new UE.Margin(16, 12, 16, 12));
    const box = UE.NewObject(UE.VerticalBox.StaticClass(), border);
    border.SetContent(box);

    let hud = null;
    try {
        hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
    }
    catch (_) {
        hud = null;
    }
    const scan = scanHud(hud);
    hudFont = scan.font;
    hudFontObject = loadGameFont(UE);

    const title = makeText(UE, border, TAG + " 属性来源（F7 隐藏）", 18, ROW_COLOR);
    box.AddChildToVerticalBox(title).SetPadding(new UE.Margin(2, 0, 2, 6));
    rows = [
        makeText(UE, border, "", 16, ROW_COLOR),
        makeText(UE, border, "", 16, ROW_COLOR),
        makeText(UE, border, "", 14, DIM_COLOR),
        makeText(UE, border, "", 13, DIM_COLOR),
    ];
    for (const row of rows) {
        box.AddChildToVerticalBox(row).SetPadding(new UE.Margin(2, 0, 2, 2));
    }

    if (scan.rootOverlay) {
        const slot = scan.rootOverlay.AddChildToOverlay(border);
        panelSlot = slot;
        panelHost = "overlay";
        try {
            slot.SetHorizontalAlignment(UE.EHorizontalAlignment.HAlign_Left);
            slot.SetVerticalAlignment(UE.EVerticalAlignment.VAlign_Top);
        }
        catch (_) {
            try {
                slot.SetHorizontalAlignment(0);
                slot.SetVerticalAlignment(0);
            }
            catch (_) {
                // keep the default alignment
            }
        }
        try {
            slot.SetPadding(new UE.Margin(designLeft(UE), PANEL_TOP, 0, 0));
        }
        catch (_) {
            // optional
        }
        widget = border;
        log("attached to HUD overlay");
    }
    else if (scan.canvas && typeof scan.canvas.AddChildToCanvas === "function") {
        const slot = scan.canvas.AddChildToCanvas(border);
        panelSlot = slot;
        panelHost = "canvas";
        try {
            slot.SetAnchors(new UE.Anchors(new UE.Vector2D(0, 0), new UE.Vector2D(0, 0)));
            slot.SetAlignment(new UE.Vector2D(0, 0));
            slot.SetPosition(new UE.Vector2D(16, 140));
            slot.SetAutoSize(true);
            slot.SetZOrder(80);
        }
        catch (_) {
            // optional
        }
        widget = border;
        log("attached to HUD canvas");
    }
    else {
        viewport = UE.SubsystemBlueprintLibrary.GetEngineSubsystem(UE.GameViewportSubsystem.StaticClass());
        if (!viewport) {
            throw new Error("viewport unavailable");
        }
        const slot = new UE.GameViewportWidgetSlot();
        const offsets = new UE.Margin();
        offsets.Left = designLeft(UE);
        offsets.Top = PANEL_TOP;
        offsets.Right = 760;
        offsets.Bottom = 320;
        slot.Offsets = offsets;
        slot.ZOrder = 999999;
        slot.bAutoRemoveOnWorldRemoved = true;
        if (!viewport.AddWidget(border, slot)) {
            throw new Error("AddWidget failed");
        }
        widget = border;
        panelHost = "viewport";
        log("attached to viewport (HUD layout unavailable)");
    }
    border.SetVisibility(UE.ESlateVisibility.Collapsed);
    refresh();
}

function toggle() {
    try {
        const UE = require("ue");
        if (!widget) {
            createPanel();
        }
        visible = !visible;
        widget.SetVisibility(visible ? UE.ESlateVisibility.Visible : UE.ESlateVisibility.Collapsed);
        if (visible) {
            updatePlacement(UE);
            refresh();
        }
        log(visible ? "shown" : "hidden");
    }
    catch (error) {
        log("toggle failed: " + error);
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
        // the world may not be ready yet
    }
}

function removePanel() {
    try {
        if (widget && viewport) {
            viewport.RemoveWidget(widget);
        }
        else if (widget) {
            const parent = widget.GetParent();
            if (parent && typeof parent.RemoveChild === "function") {
                parent.RemoveChild(widget);
            }
            if (typeof widget.RemoveFromParent === "function") {
                widget.RemoveFromParent();
            }
        }
    }
    catch (error) {
        log("panel cleanup failed: " + error);
    }
    widget = null;
    viewport = null;
    panelSlot = null;
    panelHost = null;
    rows = [];
    visible = false;
}

function stop() {
    clearTimers();
    removePanel();
    gameInstance = null;
    key = null;
    wasDown = false;
    hudFont = null;
    hudFontObject = null;
    log("stopped");
}

log("started");
every(poll, POLL_MS);
every(() => {
    if (visible) {
        refresh();
    }
}, REFRESH_MS);

exports.stop = stop;
exports.ready = true;
