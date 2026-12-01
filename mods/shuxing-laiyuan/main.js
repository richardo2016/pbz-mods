"use strict";
// 属性来源 - 实时角色属性 + 黑石 / 杀气琥珀的数量、碎片与永久加成。
// F7 开关。
//
// 布局约定：官方 HUD 内容区是居中的 3200x1440（20:9）区域，内部再缩进
// 约 60px（随屏高按 ShortestSide 缩放）。HUD 根是 SafeZone，没有
// CanvasPanel，因此面板挂到它的根 Overlay。
//
// 数据：
// - 数量：PBZBackPackSubsystem.GetUsePropAmount
// - 实时属性：PBZBlueprintFunctionLibrary.MakeAttribute + GetAttributeFromCharacter
// - 图标：PBZBackPackSubsystem.GetPropData(id).ItemIcon

const TAG = "[属性来源]";
const anchors = require("../_shared/hud-anchors");
const buffProbe = require("./buff-probe");
const danceFanProbe = require("./dance-fan-probe");
const TOGGLE_KEY = "F7";
const POLL_MS = 60;
const REFRESH_MS = 1000;
const BAR_REFRESH_MS = 200;
const BAR_ATTACH_MS = 1000;
const BAR_LABEL_OUTSIDE_GAP = 12;
const COMBAT_RESOURCE_REFRESH_MS = 200;
const COMBAT_RESOURCE_ATTACH_MS = 1000;
const COMBAT_RESOURCE_BOTTOM_OFFSET = -60;
const HUB_WIDTH = 3200;
const HUB_HEIGHT = 1440;
const HUB_INSET = 60;
const PANEL_TOP = 180;
const PANEL_WIDTH = 520;
const BUFF_PANEL_WIDTH = 380;
const BUFF_PANEL_GAP = 0;
const BUFF_REFRESH_MS = 500;
const BUFF_HOTKEY_ACTION = "PBZ_Laiyuan_ToggleBuffs";
const BUFF_HOTKEY_ATTACH_MS = 1000;
const BUFF_PANEL_GROUPS = {
    amp: { title: "增幅/减伤", side: "left" },
    basic: { title: "基础", side: "right" },
};
const ICON_SIZE = 26;
const ROW_COLOR = [0.93, 0.91, 0.87];
const DIM_COLOR = [0.66, 0.64, 0.60];
const LINE_COLOR = [0.55, 0.50, 0.42, 0.30];
const PANEL_BG = [0.02, 0.02, 0.02, 0.82];
// 外观页嵌入面板：贴在 DetailText 下方，间距 = 标题到正文间距的一半。
const EMBED_CHECK_MS = 300;
const EMBED_GAP_RATIO = 0.5;
const EMBED_MIN_GAP = 10;
const EMBED_CORNER_RADIUS = 16;
const EMBED_BG = [0.02, 0.02, 0.02, 0.86];
const EMBED_PAD_X = 10;
const EMBED_PAD_Y = 8;
const DEBUG_KEY = "F8";

const ITEMS = [
    { id: "Item_001", piece: "Item_Piece_001", name: "黑石", bonus: "攻击 / 破防" },
    { id: "Item_002", piece: "Item_Piece_002", name: "杀气琥珀", bonus: "杀气上限" },
];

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
let barLabels = null;
let barAttachAttempts = 0;
let combatResourceLabel = null;
let combatResourceHost = null;
let combatResourceSlot = null;
let buffPanels = { basic: null, amp: null };
let embeddedRows = [];
let embedWidget = null;
let embedSlot = null;
let embedHost = null;
let embedHostName = "";
let embedActive = false;
let embedWidth = 0;
let embedPosSig = "";
let embedLineGap = 0;
let embedLabelGap = 0;
let embedBg = null;
let embedLineTemplate = "";
let debugOutline = null;
let debugOutlineSig = "";
let debugKey = null;
let debugWasDown = false;
let debugStyle = false;
let buffKey = null;
let buffWasDown = false;
let buffVisible = true;
let buffHotkey = null;
let buffHotkeyEventActive = false;
let buffHotkeyFailureLogged = false;
let lastDebugKeyAt = 0;
let embedScheduled = null;
let appearanceHook = null;
let appearanceInstance = null;
let appearanceKeyProto = null;
let appearanceKeyOrig = null;
let characterHostProto = null;
let characterHostHooks = [];
let characterHostDiscovery = null;
let activeHostName = "";
let appearanceClassProto = null;
let appearanceClassHooks = [];
let embedLineSlots = [];
let debugInputHostName = "";
let debugInputHost = null;
let systembaseInputActive = false;
let systembaseInputHost = null;
let systembaseRefreshing = false;
let actionBarTextTimer = null;
let systembaseClassHooks = [];
let systembaseClassProto = null;

function log(message) {
    try {
        // loader.log 捕获 console.warn/error；console.log 不会被写入。
        console.warn(TAG + " " + message);
    }
    catch (_) {
        // 日志永远不能影响 mod
    }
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

function makeKey(UE, name) {
    const keyName = name || TOGGLE_KEY;
    try {
        return new UE.Key(keyName);
    }
    catch (_) {
        // 尝试属性赋值
    }
    try {
        const k = new UE.Key();
        k.KeyName = keyName;
        return k;
    }
    catch (_) {
        return null;
    }
}

function childrenOf(item) {
    const kids = [];
    try {
        if (typeof item.GetChildrenCount === "function") {
            const count = item.GetChildrenCount();
            for (let i = 0; i < count; i++) {
                kids.push(item.GetChildAt(i));
            }
        }
    }
    catch (_) {
        // 不是 Panel
    }
    try {
        if (typeof item.GetContent === "function") {
            const content = item.GetContent();
            if (content) {
                kids.push(content);
            }
        }
    }
    catch (_) {
        // 不是 ContentWidget
    }
    return kids;
}

function widgetChildrenOf(item) {
    const kids = childrenOf(item);
    try {
        // UserWidget 内部的控件要通过 WidgetTree.RootWidget 才能遍历到。
        const root = item.WidgetTree && item.WidgetTree.RootWidget;
        if (root && kids.indexOf(root) < 0) {
            kids.push(root);
        }
    }
    catch (_) {
        // 不是 UserWidget
    }
    return kids;
}

function walkWidgets(root, visit, limit) {
    if (!root) {
        return;
    }
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < (limit || 1200)) {
        const item = queue.shift();
        if (!item) {
            continue;
        }
        count++;
        if (visit(item) === false) {
            return;
        }
        for (const kid of widgetChildrenOf(item)) {
            queue.push(kid);
        }
    }
}

function widgetClassName(item) {
    try {
        return item.GetClass().GetName();
    }
    catch (_) {
        return "?";
    }
}

function widgetName(item) {
    try {
        return item.GetName();
    }
    catch (_) {
        return widgetClassName(item);
    }
}

function scanHud(hud) {
    const result = { canvas: null, rootOverlay: null, font: null };
    const root = hud && hud.WidgetTree && hud.WidgetTree.RootWidget;
    if (!root) {
        return result;
    }
    const queue = [root];
    let count = 0;
    while (queue.length > 0 && count < 600) {
        const item = queue.shift();
        if (!item) {
            continue;
        }
        count++;
        if (!result.canvas && typeof item.AddChildToCanvas === "function") {
            result.canvas = item;
        }
        if (!result.rootOverlay && typeof item.AddChildToOverlay === "function") {
            result.rootOverlay = item;
        }
        if (!result.font) {
            try {
                const f = item.Font;
                if (f && f.FontObject) {
                    result.font = f;
                }
            }
            catch (_) {
                // 不是文本控件
            }
        }
        for (const kid of childrenOf(item)) {
            queue.push(kid);
        }
    }
    return result;
}

function loadGameFont(UE) {
    // 地图正文样式使用的字体（Textstyle_Map1_CN / Map5_CN）。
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
            // 尝试下一个字体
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
            // 退回到扫描到的字体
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
            // 保留默认字体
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
            // 样式失败可忽略
        }
    }
    return t;
}

// 复制一个 PBZCommonLocText/TextBlock 的字体与颜色，用来保持官方样式。
function makeStyledTextFrom(UE, parent, content, source) {
    const t = UE.NewObject(UE.TextBlock.StaticClass(), parent);
    let styled = false;
    try {
        if (source && source.Font) {
            t.SetFont(source.Font);
            styled = true;
        }
    }
    catch (_) {
        // ignore
    }
    try {
        let color = null;
        if (source) {
            if (source.bUseCustomColor && source.SavedColorAndOpacity) {
                color = source.SavedColorAndOpacity;
            }
            else if (source.ColorAndOpacity) {
                color = source.ColorAndOpacity;
            }
        }
        if (color) {
            t.SetColorAndOpacity(color);
            styled = true;
        }
    }
    catch (_) {
        // ignore
    }
    if (!styled) {
        const font = fontFor(UE, 16);
        if (font) {
            try {
                t.SetFont(font);
            }
            catch (_) {
                // ignore
            }
        }
        try {
            t.SetColorAndOpacity(new UE.SlateColor(
                new UE.LinearColor(DIM_COLOR[0], DIM_COLOR[1], DIM_COLOR[2], 1),
                UE.ESlateColorStylingMode.UseColor_Specified));
        }
        catch (_) {
            // ignore
        }
    }
    t.SetText(UE.KismetTextLibrary.Conv_StringToText(content));
    return t;
}

// 1px 内线（无外框表格的分隔线）。
function makeLine(UE, parent) {
    const box = UE.NewObject(UE.SizeBox.StaticClass(), parent);
    box.SetHeightOverride(1);
    const b = UE.NewObject(UE.Border.StaticClass(), box);
    b.SetBrushColor(new UE.LinearColor(LINE_COLOR[0], LINE_COLOR[1], LINE_COLOR[2], LINE_COLOR[3]));
    box.SetContent(b);
    return box;
}

// 复用官方分隔线的 brush（Image 或 Border），失败时退回 1px 纯色线。
function makeStyledLine(UE, parent, template, height) {
    const box = UE.NewObject(UE.SizeBox.StaticClass(), parent);
    box.SetHeightOverride(Math.max(1, height || 1));
    let content = null;
    if (template) {
        try {
            if (template.Brush) {
                const img = UE.NewObject(UE.Image.StaticClass(), box);
                img.SetBrush(template.Brush);
                content = img;
            }
            else if (typeof template.GetBrush === "function") {
                const img = UE.NewObject(UE.Image.StaticClass(), box);
                img.SetBrush(template.GetBrush());
                content = img;
            }
            else if (template.Background) {
                const b = UE.NewObject(UE.Border.StaticClass(), box);
                b.SetBrush(template.Background);
                content = b;
            }
        }
        catch (_) {
            content = null;
        }
    }
    if (!content) {
        const b = UE.NewObject(UE.Border.StaticClass(), box);
        b.SetBrushColor(new UE.LinearColor(LINE_COLOR[0], LINE_COLOR[1], LINE_COLOR[2], LINE_COLOR[3]));
        content = b;
    }
    box.SetContent(content);
    return box;
}

// 矩形调试边框（只给定位到的控件用）。
function makeRectOutline(UE, width, height, color) {
    const frame = UE.NewObject(UE.SizeBox.StaticClass(), gameInstance);
    frame.SetWidthOverride(Math.max(1, width));
    frame.SetHeightOverride(Math.max(1, height));
    const overlay = UE.NewObject(UE.Overlay.StaticClass(), frame);
    frame.SetContent(overlay);
    const add = (ha, va, w, h) => {
        const box = UE.NewObject(UE.SizeBox.StaticClass(), overlay);
        if (w > 0) {
            box.SetWidthOverride(w);
        }
        if (h > 0) {
            box.SetHeightOverride(h);
        }
        const b = UE.NewObject(UE.Border.StaticClass(), box);
        b.SetBrushColor(new UE.LinearColor(color[0], color[1], color[2], 1));
        box.SetContent(b);
        const slot = overlay.AddChildToOverlay(box);
        if (slot) {
            try {
                slot.SetHorizontalAlignment(ha);
                slot.SetVerticalAlignment(va);
                slot.SetPadding(new UE.Margin(0, 0, 0, 0));
            }
            catch (_) {
                // ignore
            }
        }
    };
    add(0, 1, 0, 2); // 上
    add(0, 3, 0, 2); // 下
    add(1, 0, 2, 0); // 左
    add(3, 0, 2, 0); // 右
    return frame;
}

function designBounds(UE) {
    try {
        const size = UE.WidgetLayoutLibrary.GetViewportSize(gameInstance);
        const design = Math.min(size.X, size.Y * (HUB_WIDTH / HUB_HEIGHT));
        const inset = HUB_INSET * (size.Y / HUB_HEIGHT);
        return {
            left: Math.max(0, (size.X - design) / 2) + inset,
            right: Math.min(size.X, (size.X + design) / 2) - inset,
        };
    }
    catch (_) {
        return { left: HUB_INSET, right: HUB_INSET + HUB_WIDTH };
    }
}

function designLeft(UE) {
    return designBounds(UE).left;
}

function buffPanelPosition(UE) {
    const size = UE.WidgetLayoutLibrary.GetViewportSize(gameInstance);
    const design = Math.min(size.X, size.Y * (HUB_WIDTH / HUB_HEIGHT));
    const hubLeft = Math.max(0, (size.X - design) / 2);
    let x = hubLeft - BUFF_PANEL_WIDTH - BUFF_PANEL_GAP;
    let y = 0;
    if (x < 8) {
        // 没有左侧 outer 空间时，退回 hub 左上角。
        x = designLeft(UE);
        y = 12;
    }
    return { x, y };
}

function removeBuffPanel() {
    if (!buffPanel) {
        return;
    }
    try {
        if (buffPanel.host && typeof buffPanel.host.RemoveChild === "function") {
            buffPanel.host.RemoveChild(buffPanel.sizeBox);
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (typeof buffPanel.sizeBox.RemoveFromParent === "function") {
            buffPanel.sizeBox.RemoveFromParent();
        }
    }
    catch (_) {
        // ignore
    }
    buffPanel = null;
}

function ensureBuffPanel() {
    const UE = require("ue");
    const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
    let hud = null;
    try {
        hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
    }
    catch (_) {
        hud = null;
    }
    const scan = scanHud(hud);
    const host = scan.rootOverlay;
    if (!host) {
        return false;
    }
    log("buff panel host[" + kind + "]=" + describeWidget(host));
    const hostName = safeFullNameOf(host);
    if (buffPanel) {
        try {
            buffPanel.sizeBox.GetVisibility();
            if (buffPanel.hostName === hostName) {
                return true;
            }
        }
        catch (_) {
            // stale widget
        }
        removeAllBuffPanels();
    }
    if (!hudFontObject) {
        hudFontObject = loadGameFont(UE);
    }
    if (!hudFont) {
        hudFont = scan.font;
    }
    const sizeBox = UE.NewObject(UE.SizeBox.StaticClass(), gameInstance);
    sizeBox.SetWidthOverride(BUFF_PANEL_WIDTH);
    const border = UE.NewObject(UE.Border.StaticClass(), sizeBox);
    border.SetBrushColor(new UE.LinearColor(
        PANEL_BG[0], PANEL_BG[1], PANEL_BG[2], PANEL_BG[3]));
    border.SetPadding(new UE.Margin(12, 10, 12, 10));
    sizeBox.SetContent(border);
    const box = UE.NewObject(UE.VerticalBox.StaticClass(), border);
    border.SetContent(box);
    const title = makeText(UE, border, "增益/Buffs", 17, ROW_COLOR);
    box.AddChildToVerticalBox(title).SetPadding(new UE.Margin(2, 0, 2, 4));
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 0, 0, 4));
    const rowsBox = UE.NewObject(UE.VerticalBox.StaticClass(), border);
    box.AddChildToVerticalBox(rowsBox);
    const slot = host.AddChildToOverlay(sizeBox);
    if (!slot) {
        return false;
    }
    try {
        slot.SetHorizontalAlignment(1);
        slot.SetVerticalAlignment(1);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(80);
    }
    catch (_) {
        // ignore
    }
    try {
        sizeBox.SetVisibility(3);
    }
    catch (_) {
        // ignore
    }
    buffPanel = {
        host,
        hostName,
        sizeBox,
        slot,
        box,
        rowsBox,
        title,
        rows: [],
        lastSig: "",
        lastKeys: [],
    };
    return true;
}

function updateBuffPanel() {
    try {
        const UE = require("ue");
        const summary = buffProbe.getSummary();
        if (!summary.rows.length) {
            if (buffPanel) {
                try {
                    buffPanel.sizeBox.SetVisibility(1);
                }
                catch (_) {
                    // ignore
                }
            }
            return;
        }
        if (!ensureBuffPanel()) {
            return;
        }
        const pos = buffPanelPosition(UE);
        try {
            buffPanel.slot.SetPadding(new UE.Margin(pos.x, pos.y, 0, 0));
        }
        catch (_) {
            // ignore
        }
        try {
            buffPanel.title.SetText(UE.KismetTextLibrary.Conv_StringToText(
                "增益/Buffs（" + summary.count + "）"));
        }
        catch (_) {
            // ignore
        }
        const signature = JSON.stringify(summary.rows);
        if (signature === buffPanel.lastSig) {
            try {
                buffPanel.sizeBox.SetVisibility(3);
            }
            catch (_) {
                // ignore
            }
            return;
        }
        buffPanel.lastSig = signature;
        try {
            while (buffPanel.rowsBox.GetChildrenCount() > 0) {
                buffPanel.rowsBox.RemoveChildAt(0);
            }
        }
        catch (_) {
            // ignore
        }
        let lastGroup = "";
        const previousKeys = {};
        for (const key of (buffPanel.lastKeys || [])) {
            previousKeys[key] = true;
        }
        const currentKeys = [];
        for (const item of summary.rows) {
            currentKeys.push(item.key);
            if (item.group !== lastGroup) {
                if (lastGroup) {
                    const line = makeLine(UE, buffPanel.rowsBox);
                    buffPanel.rowsBox.AddChildToVerticalBox(line)
                        .SetPadding(new UE.Margin(0, 5, 0, 5));
                }
                const label = makeText(UE, buffPanel.rowsBox, item.group, 11, DIM_COLOR);
                buffPanel.rowsBox.AddChildToVerticalBox(label)
                    .SetPadding(new UE.Margin(2, 0, 2, 3));
                lastGroup = item.group;
            }
            const isNew = Object.keys(previousKeys).length > 0 && !previousKeys[item.key];
            const rowBorder = UE.NewObject(UE.Border.StaticClass(), buffPanel.rowsBox);
            try {
                rowBorder.SetBrushColor(isNew
                    ? new UE.LinearColor(1.0, 0.85, 0.25, 0.18)
                    : new UE.LinearColor(0, 0, 0, 0));
                rowBorder.SetPadding(new UE.Margin(4, 2, 4, 2));
            }
            catch (_) {
                // ignore
            }
            const row = UE.NewObject(UE.HorizontalBox.StaticClass(), rowBorder);
            try {
                rowBorder.SetContent(row);
            }
            catch (_) {
                // ignore
            }
            if (isNew) {
                setTimeout(() => {
                    try {
                        rowBorder.SetBrushColor(new UE.LinearColor(0, 0, 0, 0));
                    }
                    catch (_) {
                        // ignore
                    }
                }, 3000);
            }
            const left = UE.NewObject(UE.VerticalBox.StaticClass(), row);
            const leftSlot = row.AddChildToHorizontalBox(left);
            try {
                const fill = new UE.SlateChildSize();
                fill.Value = 1;
                fill.SizeRule = 1;
                leftSlot.SetSize(fill);
            }
            catch (_) {
                // ignore
            }
            const cnText = makeText(UE, left, item.cn, 14, ROW_COLOR);
            left.AddChildToVerticalBox(cnText).SetPadding(new UE.Margin(0, 0, 0, 0));
            const enText = makeText(UE, left, item.key, 11, DIM_COLOR);
            left.AddChildToVerticalBox(enText).SetPadding(new UE.Margin(0, 0, 0, 0));
            const valueColor = item.beneficial
                ? [0.35, 1.0, 0.5]
                : [1.0, 0.55, 0.2];
            const valueText = makeText(UE, row, item.formula, 14, valueColor);
            const valueSlot = row.AddChildToHorizontalBox(valueText);
            try {
                valueSlot.SetHorizontalAlignment(3);
                valueSlot.SetVerticalAlignment(2);
                valueSlot.SetPadding(new UE.Margin(8, 0, 0, 0));
            }
            catch (_) {
                // ignore
            }
            buffPanel.rowsBox.AddChildToVerticalBox(rowBorder)
                .SetPadding(new UE.Margin(0, 2, 0, 2));
        }
        buffPanel.lastKeys = currentKeys;
        try {
            buffPanel.sizeBox.SetVisibility(3);
        }
        catch (_) {
            // ignore
        }
    }
    catch (error) {
        log("buff panel failed: " + error);
    }
}

function buffPanelPositionFor(UE, side, hostWidth) {
    const size = UE.WidgetLayoutLibrary.GetViewportSize(gameInstance);
    const design = Math.min(size.X, size.Y * (HUB_WIDTH / HUB_HEIGHT));
    const hubLeft = Math.max(0, (size.X - design) / 2);
    const hubRight = hubLeft + design;
    const bounds = designBounds(UE);
    if (side === "left") {
        let x = hubLeft - BUFF_PANEL_WIDTH - BUFF_PANEL_GAP;
        let y = 0;
        if (x < 8) {
            x = bounds.left;
            y = 0;
        }
        return { x, y };
    }
    let x = hubRight + BUFF_PANEL_GAP;
    let y = 0;
    const hostW = hostWidth > 0 ? hostWidth : design;
    if (x + BUFF_PANEL_WIDTH > hostW - 8) {
        x = hostW - BUFF_PANEL_WIDTH;
        y = 0;
    }
    return { x, y };
}

function removeBuffPanelKind(kind) {
    const panel = buffPanels[kind];
    if (!panel) {
        return;
    }
    try {
        if (panel.host && typeof panel.host.RemoveChild === "function") {
            panel.host.RemoveChild(panel.sizeBox);
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (typeof panel.sizeBox.RemoveFromParent === "function") {
            panel.sizeBox.RemoveFromParent();
        }
    }
    catch (_) {
        // ignore
    }
    buffPanels[kind] = null;
}

function removeAllBuffPanels() {
    removeBuffPanelKind("amp");
    removeBuffPanelKind("basic");
}

function ensureBuffPanelKind(kind) {
    const config = BUFF_PANEL_GROUPS[kind];
    if (!config) {
        return false;
    }
    const UE = require("ue");
    const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
    let hud = null;
    try {
        hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
    }
    catch (_) {
        hud = null;
    }
    const scan = scanHud(hud);
    const host = scan.rootOverlay;
    if (!host) {
        return false;
    }
    const hostName = safeFullNameOf(host);
    const existing = buffPanels[kind];
    if (existing) {
        try {
            existing.sizeBox.GetVisibility();
            if (existing.hostName === hostName) {
                return true;
            }
        }
        catch (_) {
            // stale widget
        }
        removeBuffPanelKind(kind);
    }
    if (!hudFontObject) {
        hudFontObject = loadGameFont(UE);
    }
    if (!hudFont) {
        hudFont = scan.font;
    }
    const sizeBox = UE.NewObject(UE.SizeBox.StaticClass(), gameInstance);
    sizeBox.SetWidthOverride(BUFF_PANEL_WIDTH);
    const border = UE.NewObject(UE.Border.StaticClass(), sizeBox);
    border.SetBrushColor(new UE.LinearColor(
        PANEL_BG[0], PANEL_BG[1], PANEL_BG[2], PANEL_BG[3]));
    border.SetPadding(new UE.Margin(12, 10, 12, 10));
    sizeBox.SetContent(border);
    const box = UE.NewObject(UE.VerticalBox.StaticClass(), border);
    border.SetContent(box);
    const title = makeText(UE, border, config.title, 17, ROW_COLOR);
    box.AddChildToVerticalBox(title).SetPadding(new UE.Margin(2, 0, 2, 4));
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 0, 0, 4));
    const rowsBox = UE.NewObject(UE.VerticalBox.StaticClass(), border);
    box.AddChildToVerticalBox(rowsBox);
    const slot = host.AddChildToOverlay(sizeBox);
    if (!slot) {
        return false;
    }
    try {
        slot.SetHorizontalAlignment(1);
        slot.SetVerticalAlignment(1);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(80);
    }
    catch (_) {
        // ignore
    }
    try {
        sizeBox.SetVisibility(3);
    }
    catch (_) {
        // ignore
    }
    buffPanels[kind] = {
        kind,
        host,
        hostName,
        sizeBox,
        slot,
        box,
        rowsBox,
        title,
        lastSig: "",
        lastKeys: [],
    };
    return true;
}

function renderBuffRows(UE, panel, rows) {
    try {
        while (panel.rowsBox.GetChildrenCount() > 0) {
            panel.rowsBox.RemoveChildAt(0);
        }
    }
    catch (_) {
        // ignore
    }
    const previousKeys = {};
    for (const key of (panel.lastKeys || [])) {
        previousKeys[key] = true;
    }
    const currentKeys = [];
    for (const item of rows) {
        currentKeys.push(item.key);
        const isNew = Object.keys(previousKeys).length > 0 && !previousKeys[item.key];
        const rowBorder = UE.NewObject(UE.Border.StaticClass(), panel.rowsBox);
        try {
            rowBorder.SetBrushColor(isNew
                ? new UE.LinearColor(1.0, 0.85, 0.25, 0.18)
                : new UE.LinearColor(0, 0, 0, 0));
            rowBorder.SetPadding(new UE.Margin(4, 2, 4, 2));
        }
        catch (_) {
            // ignore
        }
        const row = UE.NewObject(UE.HorizontalBox.StaticClass(), rowBorder);
        try {
            rowBorder.SetContent(row);
        }
        catch (_) {
            // ignore
        }
        if (isNew) {
            setTimeout(() => {
                try {
                    rowBorder.SetBrushColor(new UE.LinearColor(0, 0, 0, 0));
                }
                catch (_) {
                    // ignore
                }
            }, 3000);
        }
        const left = UE.NewObject(UE.VerticalBox.StaticClass(), row);
        const leftSlot = row.AddChildToHorizontalBox(left);
        try {
            const fill = new UE.SlateChildSize();
            fill.Value = 1;
            fill.SizeRule = 1;
            leftSlot.SetSize(fill);
        }
        catch (_) {
            // ignore
        }
        const cnText = makeText(UE, left, item.cn, 14, ROW_COLOR);
        left.AddChildToVerticalBox(cnText).SetPadding(new UE.Margin(0, 0, 0, 0));
        const enText = makeText(UE, left, item.key, 11, DIM_COLOR);
        left.AddChildToVerticalBox(enText).SetPadding(new UE.Margin(0, 0, 0, 0));
        const valueColor = item.beneficial
            ? [0.35, 1.0, 0.5]
            : [1.0, 0.55, 0.2];
        const valueText = makeText(UE, row, item.formula, 14, valueColor);
        const valueSlot = row.AddChildToHorizontalBox(valueText);
        try {
            valueSlot.SetHorizontalAlignment(3);
            valueSlot.SetVerticalAlignment(2);
            valueSlot.SetPadding(new UE.Margin(8, 0, 0, 0));
        }
        catch (_) {
            // ignore
        }
        panel.rowsBox.AddChildToVerticalBox(rowBorder)
            .SetPadding(new UE.Margin(0, 2, 0, 2));
    }
    panel.lastKeys = currentKeys;
}

function updateBuffPanels() {
    try {
        const UE = require("ue");
        const summary = buffProbe.getSummary();
        const groups = { basic: [], amp: [] };
        for (const row of summary.rows) {
            if (row.group === "增幅/减伤") {
                groups.amp.push(row);
            }
            else {
                groups.basic.push(row);
            }
        }
        const danceFan = typeof danceFanProbe.getState === "function"
            ? danceFanProbe.getState()
            : null;
        if (danceFan && danceFan.equipped) {
            const percent = Math.round(danceFan.bonus * 1000) / 10;
            const meters = (danceFan.distance / 100).toFixed(1);
            const maxMeters = Math.round(danceFan.maxDistance / 100);
            groups.amp.push({
                key: "DanceFan",
                cn: "舞扇",
                formula: "+" + percent + "% (" + meters + "m/" + maxMeters + "m)",
                beneficial: true,
                group: "武器",
            });
        }
        for (const kind of ["amp", "basic"]) {
            const rows = groups[kind];
            if (!rows.length) {
                if (buffPanels[kind]) {
                    try {
                        buffPanels[kind].sizeBox.SetVisibility(1);
                    }
                    catch (_) {
                        // ignore
                    }
                }
                continue;
            }
            if (!ensureBuffPanelKind(kind)) {
                continue;
            }
            const panel = buffPanels[kind];
            const pos = buffPanelPositionFor(UE, BUFF_PANEL_GROUPS[kind].side);
            try {
                panel.slot.SetPadding(new UE.Margin(pos.x, pos.y, 0, 0));
            }
            catch (_) {
                // ignore
            }
            try {
                panel.title.SetText(UE.KismetTextLibrary.Conv_StringToText(
                    buffPanelTitle(kind, rows.length)));
            }
            catch (_) {
                // ignore
            }
            const signature = JSON.stringify(rows);
            if (signature !== panel.lastSig) {
                panel.lastSig = signature;
                renderBuffRows(UE, panel, rows);
            }
            try {
                panel.sizeBox.SetVisibility(buffVisible ? 3 : 1);
            }
            catch (_) {
                // ignore
            }
        }
    }
    catch (error) {
        log("buff panels failed: " + error);
    }
}

function buffPanelTitle(kind, count) {
    return BUFF_PANEL_GROUPS[kind].title + "（" + count + "） · F7 "
        + (buffVisible ? "隐藏" : "显示");
}

function applyBuffVisibility() {
    const UE = require("ue");
    for (const kind of ["amp", "basic"]) {
        const panel = buffPanels[kind];
        if (!panel) {
            continue;
        }
        const count = panel.lastKeys ? panel.lastKeys.length : 0;
        try {
            panel.sizeBox.SetVisibility(buffVisible && count > 0 ? 3 : 1);
        }
        catch (_) {
            // ignore
        }
        try {
            panel.title.SetText(UE.KismetTextLibrary.Conv_StringToText(
                buffPanelTitle(kind, count)));
        }
        catch (_) {
            // ignore
        }
    }
}

function toggleBuffPanels(source) {
    buffVisible = !buffVisible;
    applyBuffVisibility();
    log("buff panel " + (buffVisible ? "shown" : "hidden") + " (" + source + ")");
}

function teardownBuffHotkey() {
    const hotkey = buffHotkey;
    buffHotkey = null;
    buffHotkeyEventActive = false;
    if (!hotkey) {
        return;
    }
    try {
        const UE = require("ue");
        if (hotkey.root && typeof hotkey.root.StopListeningForInputAction === "function") {
            hotkey.root.StopListeningForInputAction(
                BUFF_HOTKEY_ACTION, UE.EInputEvent.IE_Pressed);
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (hotkey.registeredInput && hotkey.root
            && typeof hotkey.root.UnregisterInputComponent === "function") {
            hotkey.root.UnregisterInputComponent();
        }
    }
    catch (_) {
        // ignore
    }
    try {
        if (hotkey.settings && hotkey.mapping) {
            hotkey.settings.RemoveActionMapping(hotkey.mapping, true);
        }
    }
    catch (_) {
        // ignore
    }
    log("buff hotkey: event unbound");
}

// 优先把 F7 接到 HUD UserWidget 的输入组件上；UUserWidget 会把它转发到
// PlayerController.InputComponent，因此不需要 Slate 焦点。轮询只在绑定失败时兜底。
function ensureBuffHotkey() {
    if (buffHotkeyEventActive) {
        return true;
    }
    try {
        const UE = require("ue");
        if (!gameInstance) {
            return false;
        }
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
        const candidates = [];
        try {
            const root = hud.WidgetTree && hud.WidgetTree.RootWidget;
            if (root && typeof root.ListenForInputAction === "function") {
                candidates.push({ widget: root, label: "root " + safeFullNameOf(root) });
            }
        }
        catch (_) {
            // ignore
        }
        try {
            if (typeof hud.ListenForInputAction === "function") {
                candidates.push({ widget: hud, label: "hud " + safeFullNameOf(hud) });
            }
        }
        catch (_) {
            // ignore
        }
        if (!candidates.length) {
            if (!buffHotkeyFailureLogged) {
                buffHotkeyFailureLogged = true;
                log("buff hotkey: no UserWidget input listener yet");
            }
            return false;
        }
        const settings = UE.InputSettings.GetInputSettings();
        if (!settings) {
            return false;
        }
        const mapping = new UE.InputActionKeyMapping();
        mapping.ActionName = BUFF_HOTKEY_ACTION;
        mapping.Key = new UE.Key("F7");
        try {
            settings.RemoveActionMapping(mapping, false);
        }
        catch (_) {
            // ignore
        }
        settings.AddActionMapping(mapping, true);
        const listener = makeInputDelegate(() => toggleBuffPanels("event"));
        for (const candidate of candidates) {
            const widget = candidate.widget;
            let registeredInput = false;
            try {
                if (!widget.InputComponent
                    && typeof widget.RegisterInputComponent === "function") {
                    widget.RegisterInputComponent();
                    registeredInput = true;
                }
            }
            catch (_) {
                registeredInput = false;
            }
            try {
                widget.ListenForInputAction(
                    BUFF_HOTKEY_ACTION, UE.EInputEvent.IE_Pressed, false, listener);
                let listening = true;
                try {
                    if (typeof widget.IsListeningForInputAction === "function") {
                        listening = !!widget.IsListeningForInputAction(BUFF_HOTKEY_ACTION);
                    }
                }
                catch (_) {
                    // ignore
                }
                if (!listening) {
                    throw new Error("IsListeningForInputAction=false");
                }
                buffHotkey = {
                    root: widget,
                    settings,
                    mapping,
                    registeredInput,
                };
                buffHotkeyEventActive = true;
                buffHotkeyFailureLogged = false;
                log("buff hotkey: event bound via " + candidate.label
                    + " action=" + BUFF_HOTKEY_ACTION);
                return true;
            }
            catch (error) {
                log("buff hotkey: bind failed via " + candidate.label + ": " + error);
                try {
                    if (registeredInput
                        && typeof widget.UnregisterInputComponent === "function") {
                        widget.UnregisterInputComponent();
                    }
                }
                catch (_) {
                    // ignore
                }
            }
        }
        try {
            settings.RemoveActionMapping(mapping, true);
        }
        catch (_) {
            // ignore
        }
        if (!buffHotkeyFailureLogged) {
            buffHotkeyFailureLogged = true;
            log("buff hotkey: event bind failed; polling fallback stays active");
        }
        return false;
    }
    catch (error) {
        if (!buffHotkeyFailureLogged) {
            buffHotkeyFailureLogged = true;
            log("buff hotkey: setup failed; polling fallback stays active: " + error);
        }
        return false;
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

function readAttribute(UE, character, name) {
    try {
        const attr = UE.PBZBlueprintFunctionLibrary.MakeAttribute(
            name, UE.BasicAttributeSet.StaticClass());
        return Number(UE.PBZBlueprintFunctionLibrary.GetAttributeFromCharacter(character, attr));
    }
    catch (_) {
        return null;
    }
}

function findBars(hud) {
    let rootBar = null;
    let hp = null;
    let shachi = null;

    try {
        rootBar = hud && hud.WB_PlayerHPBar_82;
    }
    catch (_) {
        rootBar = null;
    }
    if (rootBar) {
        try {
            hp = rootBar.AnimHPBar_1;
        }
        catch (_) {
            hp = null;
        }
        try {
            shachi = rootBar.AnimBreakmeterBar;
        }
        catch (_) {
            shachi = null;
        }
    }

    if (!hp || !shachi) {
        const scanRoot = (rootBar && rootBar.WidgetTree && rootBar.WidgetTree.RootWidget)
            || (hud && hud.WidgetTree && hud.WidgetTree.RootWidget);
        walkWidgets(scanRoot, (item) => {
            const cls = widgetClassName(item);
            if (!hp && /PBZAnimProgressBar1/i.test(cls)) {
                hp = item;
            }
            if (!shachi && /PBZAnimProgressBar2/i.test(cls)) {
                shachi = item;
            }
            return !(hp && shachi);
        });
    }

    return { rootBar, hp, shachi };
}

function findBarOverlayHost(widget) {
    if (!widget) {
        return null;
    }
    const root = widget.WidgetTree && widget.WidgetTree.RootWidget;
    if (root && typeof root.AddChildToOverlay === "function") {
        return { host: root, mode: "root-overlay" };
    }
    if (root && typeof root.AddChildToCanvas === "function") {
        return { host: root, mode: "root-canvas" };
    }

    let found = null;
    walkWidgets(root, (item) => {
        if (typeof item.AddChildToOverlay === "function") {
            found = { host: item, mode: "child-overlay" };
            return false;
        }
        if (typeof item.AddChildToCanvas === "function") {
            found = { host: item, mode: "child-canvas" };
            return false;
        }
        return true;
    }, 200);
    if (found) {
        return found;
    }

    try {
        const parent = widget.GetParent();
        if (parent && typeof parent.AddChildToOverlay === "function") {
            return { host: parent, mode: "parent-overlay" };
        }
    }
    catch (_) {
        // 没有可用父节点
    }
    return null;
}

function removeBarLabels() {
    if (!barLabels) {
        return;
    }
    for (const entry of [barLabels.hp, barLabels.shachi]) {
        try {
            if (entry && entry.container && entry.host && typeof entry.host.RemoveChild === "function") {
                entry.host.RemoveChild(entry.container);
            }
            if (entry && entry.container && typeof entry.container.RemoveFromParent === "function") {
                entry.container.RemoveFromParent();
            }
        }
        catch (_) {
            // 清理失败不阻塞热重载
        }
    }
    barLabels = null;
}

function barLabelsLive() {
    try {
        return !!(barLabels
            && barLabels.hp && barLabels.hp.container && barLabels.hp.container.GetParent()
            && barLabels.shachi && barLabels.shachi.container && barLabels.shachi.container.GetParent());
    }
    catch (_) {
        return false;
    }
}

function safeDesiredSize(widget) {
    try {
        if (widget && typeof widget.GetDesiredSize === "function") {
            const s = widget.GetDesiredSize();
            return { x: Number(s.X), y: Number(s.Y) };
        }
    }
    catch (_) {
        // 某些控件还没有布局
    }
    return null;
}

function describeWidget(widget) {
    const size = safeDesiredSize(widget);
    return widgetClassName(widget) + ":" + widgetName(widget)
        + " size=" + (size ? size.x + "x" + size.y : "?");
}

// 条的材质长度不会反映到 Overlay 的右对齐上。RootWidget 可能只是一个
// 很小的布局壳，所以向上找第一个有实际宽度的布局，再用 RenderTranslation
// 把文字推到该宽度右侧。
function resolveBarWidth(host, rootBar) {
    let current = host;
    for (let i = 0; i < 8 && current; i++) {
        const size = safeDesiredSize(current);
        if (size && isFinite(size.x) && size.x >= 120) {
            return { width: size.x, source: describeWidget(current) };
        }
        if (current === rootBar) {
            break;
        }
        try {
            current = current.GetParent();
        }
        catch (_) {
            break;
        }
    }
    const rootSize = safeDesiredSize(rootBar);
    if (rootSize && isFinite(rootSize.x) && rootSize.x > 0) {
        return { width: rootSize.x, source: "rootBar " + describeWidget(rootBar) };
    }
    return { width: 0, source: "none" };
}

function measureBarWidth(host, rootBar, bar) {
    const base = resolveBarWidth(host, rootBar);
    let barX = 0;
    let scope = 0;
    let scaleX = 0;
    try {
        barX = Number(bar && bar.BarX);
    }
    catch (_) {
        barX = 0;
    }
    try {
        scope = Number(bar && bar.Scope);
    }
    catch (_) {
        scope = 0;
    }
    try {
        scaleX = Number(rootBar && rootBar.ScaleX);
    }
    catch (_) {
        scaleX = 0;
    }

    // BarX 是 PBZAnimProgressBar1/2 自己记录的条长。优先用它；
    // 若它还没初始化，再用控件宽度乘蓝图 ScaleX 作为兜底。
    if (isFinite(barX) && barX > 0) {
        const width = scope > 0 && scope < 20 ? barX * scope : barX;
        return {
            width,
            source: "BarX=" + barX + (scope > 0 ? " * Scope=" + scope : ""),
        };
    }
    if (base.width > 0 && isFinite(scaleX) && scaleX > 1 && scaleX < 20) {
        return { width: base.width * scaleX, source: base.source + " * ScaleX=" + scaleX };
    }
    return base;
}

function computeBarEnds(rootBar, hpBar, shachiBar) {
    let shachiEnd = 0;
    try {
        const glow = rootBar.NS_UI_ShaChiBar_Full_001;
        shachiEnd = Number(glow.RenderTransform.Translation.X);
    }
    catch (_) {
        shachiEnd = 0;
    }
    const shachiBarX = Number(shachiBar && shachiBar.BarX);
    const hpBarX = Number(hpBar && hpBar.BarX);
    if (isFinite(shachiEnd) && shachiEnd > 0 && isFinite(shachiBarX) && shachiBarX > 0
        && isFinite(hpBarX) && hpBarX > 0) {
        const endOffset = shachiEnd - shachiBarX;
        return {
            hp: hpBarX + endOffset,
            shachi: shachiEnd,
            source: "endGlow=" + shachiEnd + " - shaBarX=" + shachiBarX
                + " => fixedOffset=" + endOffset,
        };
    }
    return { hp: 0, shachi: 0, source: "none" };
}

function addBarLabel(UE, target, content, size, color, rootBar) {
    const fallback = measureBarWidth(target.host, rootBar, target.bar);
    const widthInfo = target.labelEnd > 0
        ? { width: target.labelEnd, source: target.labelEndSource || "bar end" }
        : fallback;
    const row = UE.NewObject(UE.HorizontalBox.StaticClass(), target.host);
    const spacer = UE.NewObject(UE.SizeBox.StaticClass(), row);
    spacer.SetWidthOverride(Math.max(0, widthInfo.width + BAR_LABEL_OUTSIDE_GAP));
    spacer.SetHeightOverride(1);
    row.AddChildToHorizontalBox(spacer);

    const label = makeText(UE, row, content, size, color);
    try {
        // 固定文本区域宽度 + 左对齐，避免数字位数变化时改变左边缘。
        label.SetMinDesiredWidth(120);
        label.SetJustification(0);
        label.SetAutoWrapText(false);
    }
    catch (_) {
        // 样式失败不影响可用性
    }
    try {
        label.SetShadowColorAndOpacity(new UE.LinearColor(0, 0, 0, 0.9));
        label.SetShadowOffset(new UE.Vector2D(1, 1));
    }
    catch (_) {
        // 阴影是可选样式
    }

    if (target.mode === "root-canvas" || target.mode === "child-canvas") {
        row.AddChildToHorizontalBox(label).SetVerticalAlignment(2);
        const slot = target.host.AddChildToCanvas(row);
        if (!slot) {
            return null;
        }
        try {
            slot.SetAnchors(new UE.Anchors(new UE.Vector2D(0, 0.5), new UE.Vector2D(0, 0.5)));
            slot.SetAlignment(new UE.Vector2D(0, 0.5));
            slot.SetPosition(new UE.Vector2D(0, 0));
            slot.SetAutoSize(true);
            slot.SetZOrder(20);
        }
        catch (_) {
            // 保留默认
        }
        return { widget: label, container: row, slot, host: target.host, width: widthInfo.width };
    }

    row.AddChildToHorizontalBox(label).SetVerticalAlignment(2);
    const slot = target.host.AddChildToOverlay(row);
    if (!slot) {
        return null;
    }
    try {
        // 行容器从左侧起排；前面的 spacer 固定了文字的左边缘位置。
        // HAlign_Left = 1, VAlign_Center = 2。
        slot.SetHorizontalAlignment(1);
        slot.SetVerticalAlignment(2);
        slot.SetPadding(new UE.Margin(0, 0, 0, 0));
        slot.SetZOrder(20);
    }
    catch (_) {
        // 保留默认
    }

    log("bar label [" + target.mode + "] host=" + describeWidget(target.host)
        + " width=" + widthInfo.width + " from " + widthInfo.source
        + " gap=" + BAR_LABEL_OUTSIDE_GAP + " align=" + describeSlot(slot));
    return { widget: label, container: row, slot, host: target.host, width: widthInfo.width };
}

function describeSlot(slot) {
    try {
        const p = slot.Padding;
        return "h=" + slot.HorizontalAlignment + ",v=" + slot.VerticalAlignment
            + ",padding=" + (p ? [p.Left, p.Top, p.Right, p.Bottom].join(",") : "?");
    }
    catch (_) {
        return "?";
    }
}

function ensureBarLabels() {
    try {
        if (!gameInstance) {
            noteBarAttach("waiting for game instance");
            return false;
        }
        if (barLabelsLive()) {
            return true;
        }
        removeBarLabels();

        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            noteBarAttach("waiting for player controller");
            return false;
        }
        if (!hudFontObject) {
            hudFontObject = loadGameFont(UE);
        }

        let hud = null;
        try {
            hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
        }
        catch (_) {
            hud = null;
        }
        if (!hud) {
            noteBarAttach("waiting for HUD layout");
            return false;
        }
        const bars = findBars(hud);
        if (!bars.hp || !bars.shachi) {
            noteBarAttach("bars not found hp=" + !!bars.hp + " shachi=" + !!bars.shachi);
            return false;
        }
        const hpTarget = findBarOverlayHost(bars.hp);
        const shachiTarget = findBarOverlayHost(bars.shachi);
        if (!hpTarget || !shachiTarget) {
            noteBarAttach("host not found hp=" + !!hpTarget + " shachi=" + !!shachiTarget);
            return false;
        }

        hpTarget.bar = bars.hp;
        shachiTarget.bar = bars.shachi;
        const ends = computeBarEnds(bars.rootBar, bars.hp, bars.shachi);
        hpTarget.labelEnd = ends.hp;
        hpTarget.labelEndSource = "hpEnd=" + ends.hp + " from " + ends.source;
        shachiTarget.labelEnd = ends.shachi;
        shachiTarget.labelEndSource = "shaEnd=" + ends.shachi + " from " + ends.source;
        const hp = addBarLabel(UE, hpTarget, "--/--", 15, ROW_COLOR, bars.rootBar);
        const shachi = addBarLabel(UE, shachiTarget, "--/--", 14, [0.72, 0.84, 1.0], bars.rootBar);
        if (!hp || !shachi) {
            try {
                if (hp) {
                    hp.container.RemoveFromParent();
                }
                if (shachi) {
                    shachi.container.RemoveFromParent();
                }
            }
            catch (_) {
                // 忽略
            }
            noteBarAttach("label slot failed hp=" + !!hp + " shachi=" + !!shachi);
            return false;
        }

        barLabels = { hp, shachi, rootBar: bars.rootBar };
        barAttachAttempts = 0;
        log("bar labels attached hp=" + hpTarget.mode + ":" + widgetName(bars.hp)
            + " shachi=" + shachiTarget.mode + ":" + widgetName(bars.shachi)
            + " hpEnd=" + ends.hp + " shaEnd=" + ends.shachi);
        return true;
    }
    catch (error) {
        log("bar labels attach failed: " + error);
        return false;
    }
}

function noteBarAttach(message) {
    barAttachAttempts++;
    if (barAttachAttempts <= 4) {
        log("bar labels: " + message);
    }
}

function combatResourceLive() {
    try {
        return !!(combatResourceLabel && combatResourceLabel.widget
            && combatResourceLabel.widget.GetParent());
    }
    catch (_) {
        return false;
    }
}

function removeCombatResourceLabel() {
    try {
        if (combatResourceLabel && combatResourceHost
            && typeof combatResourceHost.RemoveChild === "function") {
            combatResourceHost.RemoveChild(combatResourceLabel.widget);
        }
        if (combatResourceLabel && typeof combatResourceLabel.widget.RemoveFromParent === "function") {
            combatResourceLabel.widget.RemoveFromParent();
        }
    }
    catch (_) {
        // ignore
    }
    combatResourceLabel = null;
    combatResourceHost = null;
    combatResourceSlot = null;
}

function ensureCombatResourceLabel() {
    try {
        if (combatResourceLive()) {
            return true;
        }
        removeCombatResourceLabel();
        if (!gameInstance) {
            return false;
        }
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return false;
        }
        if (!hudFontObject) {
            hudFontObject = loadGameFont(UE);
        }
        let hud = null;
        try {
            hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
        }
        catch (_) {
            hud = null;
        }
        const weaponUI = hud && hud.W_WeaponUI;
        const action = weaponUI && weaponUI.PureShaChiAction;
        const pnum = weaponUI && weaponUI.PureShachiNum;
        if (!weaponUI || (!action && !pnum)) {
            return false;
        }
        let host = null;
        try {
            // G、精纯杀气图标、原来的数字 2 都在这个 100x100 行容器里。
            host = pnum.GetParent();
        }
        catch (_) {
            host = null;
        }
        if (!host) {
            host = anchors.findSlotOverlay(action || pnum);
        }
        if (!host) {
            log("combat resource: slot not found");
            return false;
        }
        const label = makeText(UE, host, "--/--", 15, [0.74, 0.56, 1.0]);
        let sourceFontUsed = false;
        try {
            const sourceFont = pnum && pnum.Font;
            if (sourceFont) {
                label.SetFont(sourceFont);
                sourceFontUsed = true;
                log("combat resource font from PureShachiNum size="
                    + sourceFont.Size + " typeface=" + sourceFont.TypefaceFontName);
            }
        }
        catch (_) {
            // fall through to the shared game font
        }
        if (!sourceFontUsed) {
            try {
                const boldFont = fontFor(UE, 15);
                if (boldFont) {
                    boldFont.TypefaceFontName = "Bold";
                    label.SetFont(boldFont);
                }
            }
            catch (_) {
                // fall through
            }
        }
        try {
            label.SetJustification(1);
            label.SetMinDesiredWidth(72);
        }
        catch (_) {
            // optional styling
        }
        try {
            label.SetShadowColorAndOpacity(new UE.LinearColor(0, 0, 0, 0.9));
            label.SetShadowOffset(new UE.Vector2D(1, 1));
        }
        catch (_) {
            // optional styling
        }
        const slot = host.AddChildToOverlay(label);
        if (!slot) {
            label.RemoveFromParent();
            return false;
        }
        slot.SetHorizontalAlignment(2);
        slot.SetVerticalAlignment(3);
        slot.SetPadding(new UE.Margin(0, 0, 0, COMBAT_RESOURCE_BOTTOM_OFFSET));
        slot.SetZOrder(20);
        combatResourceLabel = { widget: label };
        combatResourceHost = host;
        combatResourceSlot = slot;
        log("combat resource attached host=" + anchors.describeWidget(host));
        return true;
    }
    catch (error) {
        log("combat resource attach failed: " + error);
        return false;
    }
}

function refreshCombatResource() {
    try {
        if (!gameInstance || !ensureCombatResourceLabel()) {
            return;
        }
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return;
        }
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        let count = player ? readAttribute(UE, player, "UltimateChargeCount") : null;
        let max = player ? readAttribute(UE, player, "UltimateChargeCount_Max") : null;
        const charge = player ? readAttribute(UE, player, "UltimateCharge") : null;
        const chargeMax = player ? readAttribute(UE, player, "UltimateCharge_Max") : null;
        let current = count;
        if (count !== null && charge !== null && chargeMax !== null
            && isFinite(count) && isFinite(charge) && isFinite(chargeMax) && chargeMax > 0) {
            // 显示“已充满层数 + 下一层进度”，例如 2 + 26.695/100 = 2.267/3。
            current = count + Math.min(0.999999, Math.max(0, charge / chargeMax));
        }
        if (current === null || max === null || !isFinite(current) || !isFinite(max) || max <= 0) {
            const backpack = UE.SubsystemBlueprintLibrary.GetWorldSubsystem(
                pc, UE.PBZBackPackSubsystem.StaticClass());
            if (backpack) {
                current = Number(backpack.GetCurrentUltimateCharge());
                max = Number(backpack.GetMaxUltimateCharge());
            }
        }
        const text = isFinite(current) && isFinite(max)
            ? formatCombatResource(current, max)
            : "--/--";
        combatResourceLabel.widget.SetText(
            UE.KismetTextLibrary.Conv_StringToText(text));
    }
    catch (error) {
        log("combat resource refresh failed: " + error);
    }
}

function formatCombatResource(current, max) {
    const maxText = String(Math.round(max));
    if (Math.abs(current - Math.round(current)) < 0.0005) {
        return String(Math.round(current)) + "/" + maxText;
    }
    return current.toFixed(3) + "/" + maxText;
}

function readBarFallback(bar, ratioName, maxName) {
    try {
        const max = Number(bar[maxName]);
        const ratio = Number(bar[ratioName]);
        if (isFinite(max) && max > 0 && isFinite(ratio)) {
            return { current: Math.round(max * ratio), max };
        }
    }
    catch (_) {
        // 属性读取失败
    }
    return { current: null, max: null };
}

function pairText(current, max) {
    if (current === null || max === null || !isFinite(current) || !isFinite(max)) {
        return "--/--";
    }
    return Math.round(current) + "/" + Math.round(max);
}

function refreshBarLabels() {
    try {
        if (!gameInstance || !barLabelsLive()) {
            return;
        }
        const UE = require("ue");
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (!player) {
            return;
        }

        let hp = readAttribute(UE, player, "Health");
        let hpMax = readAttribute(UE, player, "Health_Max");
        let shachi = readAttribute(UE, player, "Shachi");
        let shachiMax = readAttribute(UE, player, "Shachi_Max");

        if (hp === null || hpMax === null || !isFinite(hpMax) || hpMax <= 0) {
            const fallback = readBarFallback(barLabels.rootBar, "HPBarRatio", "OriMaxHP");
            hp = fallback.current;
            hpMax = fallback.max;
        }
        if (shachi === null || shachiMax === null || !isFinite(shachiMax) || shachiMax <= 0) {
            const fallback = readBarFallback(barLabels.rootBar, "ShachiBarRatio", "OriMaxShachi");
            shachi = fallback.current;
            shachiMax = fallback.max;
        }

        barLabels.hp.widget.SetText(
            UE.KismetTextLibrary.Conv_StringToText(pairText(hp, hpMax)));
        barLabels.shachi.widget.SetText(
            UE.KismetTextLibrary.Conv_StringToText(pairText(shachi, shachiMax)));
    }
    catch (error) {
        log("bar labels refresh failed: " + error);
    }
}

function attrText(value, name) {
    if (value === null || !isFinite(value)) {
        return name + " ?";
    }
    return name + " " + Math.round(value);
}

function setRowTextIn(rowList, index, content) {
    if (!rowList || index < 0 || index >= rowList.length || !rowList[index]) {
        return;
    }
    try {
        const UE = require("ue");
        rowList[index].SetText(UE.KismetTextLibrary.Conv_StringToText(content));
    }
    catch (_) {
        // 忽略
    }
}

function setRowText(index, content) {
    setRowTextIn(rows, index, content);
    setRowTextIn(embeddedRows, index, content);
}

function refresh() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const player = UE.GameplayStatics.GetPlayerCharacter(gameInstance, 0);
        if (!pc) {
            return;
        }
        const stone = readCount(UE, pc, "Item_001");
        const amber = readCount(UE, pc, "Item_002");
        const stonePieces = readCount(UE, pc, "Item_Piece_001");
        const amberPieces = readCount(UE, pc, "Item_Piece_002");
        const attack = player ? readAttribute(UE, player, "Attack") : null;
        const shachiMax = player ? readAttribute(UE, player, "Shachi_Max") : null;
        const healthMax = player ? readAttribute(UE, player, "Health_Max") : null;

        setRowText(0, attrText(attack, "攻击") + "　" + attrText(shachiMax, "杀气上限") + "　" + attrText(healthMax, "生命上限"));
        setRowText(1, "黑石 ×" + (stone === null ? "?" : stone) + "　碎片 " + (stonePieces === null ? "?" : stonePieces) + "/4");
        setRowText(2, "攻击 / 破防 +" + (stone === null ? "?" : stone * 10) + "%");
        setRowText(3, "杀气琥珀 ×" + (amber === null ? "?" : amber) + "　碎片 " + (amberPieces === null ? "?" : amberPieces) + "/4");
        setRowText(4, "杀气上限 +" + (amber === null ? "?" : amber * 10) + "%");
    }
    catch (error) {
        log("refresh failed: " + error);
    }
}

function makeIcon(UE, parent, itemID) {
    const image = UE.NewObject(UE.Image.StaticClass(), parent);
    try {
        const prop = UE.PBZBackPackSubsystem.GetPropData(itemID);
        if (prop && prop.ItemIcon) {
            image.SetBrushFromSoftTexture(prop.ItemIcon, true);
        }
    }
    catch (error) {
        log("icon failed for " + itemID + ": " + error);
    }
    return image;
}

// 一个物品条目：图标 + 两行（数量/碎片，加成）。
function addItemBlock(UE, box, textIndex, rowList) {
    const row = UE.NewObject(UE.HorizontalBox.StaticClass(), box);
    const iconBox = UE.NewObject(UE.SizeBox.StaticClass(), row);
    iconBox.SetWidthOverride(ICON_SIZE);
    iconBox.SetHeightOverride(ICON_SIZE);
    iconBox.SetContent(makeIcon(UE, iconBox, ITEMS[textIndex].id));
    row.AddChildToHorizontalBox(iconBox).SetPadding(new UE.Margin(0, 1, 8, 0));

    const texts = UE.NewObject(UE.VerticalBox.StaticClass(), row);
    row.AddChildToHorizontalBox(texts);
    const head = makeText(UE, texts, "", 16, ROW_COLOR);
    texts.AddChildToVerticalBox(head).SetPadding(new UE.Margin(0, 0, 0, 1));
    const bonus = makeText(UE, texts, "", 14, DIM_COLOR);
    texts.AddChildToVerticalBox(bonus).SetPadding(new UE.Margin(0, 0, 0, 1));
    box.AddChildToVerticalBox(row).SetPadding(new UE.Margin(0, 2, 0, 2));
    rowList[textIndex * 2 + 1] = head;
    rowList[textIndex * 2 + 2] = bonus;
}

// 圆角底色：用 SlateBrush 的 RoundedBox，失败时退回普通底色。
function applyRoundedBackground(UE, border, rgba) {
    try {
        const brush = new UE.SlateBrush();
        brush.DrawAs = 4; // ESlateBrushDrawType.RoundedBox
        const tint = new UE.SlateColor();
        tint.SpecifiedColor = new UE.LinearColor(rgba[0], rgba[1], rgba[2], rgba[3]);
        brush.TintColor = tint;
        const outline = new UE.SlateBrushOutlineSettings();
        let radii = null;
        try {
            radii = new UE.Vector4();
            radii.X = EMBED_CORNER_RADIUS;
            radii.Y = EMBED_CORNER_RADIUS;
            radii.Z = EMBED_CORNER_RADIUS;
            radii.W = EMBED_CORNER_RADIUS;
        }
        catch (_) {
            radii = null;
        }
        if (radii) {
            outline.CornerRadii = radii;
        }
        // 0 = FixedRadius，避免按半高比例算圆角；1 = HalfHeightRadius（忽略 CornerRadii）。
        try {
            outline.RoundingType = UE.ESlateBrushRoundingType.FixedRadius;
        }
        catch (_) {
            outline.RoundingType = 0;
        }
        brush.OutlineSettings = outline;
        border.SetBrush(brush);
        try {
            const readBack = border.Background;
            log("rounded brush drawAs=" + readBack.DrawAs
                + " roundingType=" + readBack.OutlineSettings.RoundingType
                + " radius=" + readBack.OutlineSettings.CornerRadii.X);
        }
        catch (_) {
            // ignore
        }
        return;
    }
    catch (_) {
        // 退回普通底色
    }
    try {
        border.SetBrushColor(new UE.LinearColor(rgba[0], rgba[1], rgba[2], rgba[3]));
    }
    catch (_) {
        // 忽略
    }
}

// 构建面板内容（不含挂载）。返回 SizeBox 与可刷新的文本行。
function buildPanelWidget(UE, titleText, width, options) {
    const opts = options || {};
    const sizeBox = UE.NewObject(UE.SizeBox.StaticClass(), gameInstance);
    sizeBox.SetWidthOverride(width);
    const border = UE.NewObject(UE.Border.StaticClass(), sizeBox);
    if (opts.rounded) {
        applyRoundedBackground(UE, border, EMBED_BG);
    }
    else {
        border.SetBrushColor(new UE.LinearColor(PANEL_BG[0], PANEL_BG[1], PANEL_BG[2], PANEL_BG[3]));
    }
    border.SetPadding(new UE.Margin(16, 12, 16, 12));
    sizeBox.SetContent(border);
    const box = UE.NewObject(UE.VerticalBox.StaticClass(), border);
    border.SetContent(box);

    const title = makeText(UE, border, titleText, 19, ROW_COLOR);
    box.AddChildToVerticalBox(title).SetPadding(new UE.Margin(2, 0, 2, 6));
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 0, 0, 6));

    // 1) 角色实时属性（优先级最高）
    const attrHeader = makeText(UE, border, "当前属性", 13, DIM_COLOR);
    box.AddChildToVerticalBox(attrHeader).SetPadding(new UE.Margin(2, 0, 2, 2));
    const localRows = [null, null, null, null, null];
    localRows[0] = makeText(UE, border, "", 17, ROW_COLOR);
    box.AddChildToVerticalBox(localRows[0]).SetPadding(new UE.Margin(2, 0, 2, 6));
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 0, 0, 4));

    // 2) 黑石 / 杀气琥珀（碎片与加成并入各自条目）
    addItemBlock(UE, box, 0, localRows);
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 4, 0, 4));
    addItemBlock(UE, box, 1, localRows);
    return { sizeBox, rows: localRows };
}

// 外观页嵌入面板：无底色，标题样式照抄 "外观" 节点；横线上下间距用 lineGap。
function buildEmbeddedPanel(UE, width, titleSource, lineGap, lineTemplate, lineHeight, labelGap) {
    const sizeBox = UE.NewObject(UE.SizeBox.StaticClass(), gameInstance);
    sizeBox.SetWidthOverride(width);
    const overlay = UE.NewObject(UE.Overlay.StaticClass(), sizeBox);
    sizeBox.SetContent(overlay);

    // 调试底色：默认隐藏，F8 打开。
    const bg = UE.NewObject(UE.Border.StaticClass(), overlay);
    applyRoundedBackground(UE, bg, EMBED_BG);
    try {
        bg.SetVisibility(debugStyle ? 4 : 1);
    }
    catch (_) {
        // ignore
    }
    const bgSlot = overlay.AddChildToOverlay(bg);
    if (bgSlot) {
        try {
            bgSlot.SetHorizontalAlignment(0);
            bgSlot.SetVerticalAlignment(0);
            bgSlot.SetPadding(new UE.Margin(0, 0, 0, 0));
            bgSlot.SetZOrder(0);
        }
        catch (_) {
            // ignore
        }
    }

    const box = UE.NewObject(UE.VerticalBox.StaticClass(), overlay);
    const contentSlot = overlay.AddChildToOverlay(box);
    if (contentSlot) {
        try {
            contentSlot.SetHorizontalAlignment(0);
            contentSlot.SetVerticalAlignment(1);
            contentSlot.SetPadding(new UE.Margin(EMBED_PAD_X, EMBED_PAD_Y, EMBED_PAD_X, EMBED_PAD_Y));
            contentSlot.SetZOrder(1);
        }
        catch (_) {
            // ignore
        }
    }

    // 标题 "属性"，字体/颜色取 "外观" 节点。
    const header = makeStyledTextFrom(UE, box, "属性", titleSource);
    let headerWidget = header;
    try {
        const headerButton = UE.NewObject(UE.Button.StaticClass(), box);
        if (headerButton) {
            headerButton.SetBackgroundColor(new UE.LinearColor(0, 0, 0, 0));
            const contentSlot = headerButton.SetContent(header);
            if (contentSlot) {
                try {
                    // 内容槽左对齐，Button 本身仍占满整行，点击区域更大。
                    contentSlot.SetHorizontalAlignment(1);
                    contentSlot.SetPadding(new UE.Margin(0, 0, 0, 0));
                }
                catch (_) {
                    // ignore
                }
            }
            headerWidget = headerButton;
            try {
                headerButton.OnClicked.Add(() => {
                    debugStyle = !debugStyle;
                    applyDebugStyle();
                    log("debug style " + (debugStyle ? "on" : "off") + " (header click)");
                });
                log("appearance header toggle: bound");
            }
            catch (error) {
                log("appearance header toggle bind failed: " + error);
            }
        }
    }
    catch (_) {
        headerWidget = header;
    }
    const headerSlot = box.AddChildToVerticalBox(headerWidget);
    headerSlot.SetPadding(new UE.Margin(0, 0, 0, 0));

    const localRows = [null, null, null, null, null];
    const lineSlots = [];
    const addLine = (topGap, bottomGap) => {
        const slot = box.AddChildToVerticalBox(
            makeStyledLine(UE, box, lineTemplate, lineHeight));
        try {
            slot.SetPadding(new UE.Margin(0, topGap, 0, bottomGap));
        }
        catch (_) {
            // ignore
        }
        lineSlots.push(slot);
    };

    addLine(labelGap, lineGap);
    const attrHeader = makeText(UE, box, "当前属性", 13, DIM_COLOR);
    box.AddChildToVerticalBox(attrHeader).SetPadding(new UE.Margin(0, 0, 0, 2));
    localRows[0] = makeText(UE, box, "", 17, ROW_COLOR);
    box.AddChildToVerticalBox(localRows[0]).SetPadding(new UE.Margin(0, 0, 0, 2));
    addLine(lineGap, lineGap);
    addItemBlock(UE, box, 0, localRows);
    addLine(lineGap, lineGap);
    addItemBlock(UE, box, 1, localRows);

    return { sizeBox, rows: localRows, bg, lineSlots };
}

function createPanel() {
    const UE = require("ue");
    const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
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

    const built = buildPanelWidget(UE, "属性来源（F7 隐藏）", PANEL_WIDTH);
    const sizeBox = built.sizeBox;
    rows = built.rows;

    if (scan.rootOverlay) {
        const slot = scan.rootOverlay.AddChildToOverlay(sizeBox);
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
                // 保留默认
            }
        }
        try {
            slot.SetPadding(new UE.Margin(designLeft(UE), PANEL_TOP, 0, 0));
        }
        catch (_) {
            // 可选
        }
        widget = sizeBox;
        log("attached to HUD overlay");
    }
    else if (scan.canvas && typeof scan.canvas.AddChildToCanvas === "function") {
        const slot = scan.canvas.AddChildToCanvas(sizeBox);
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
            // 可选
        }
        widget = sizeBox;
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
        if (!viewport.AddWidget(sizeBox, slot)) {
            throw new Error("AddWidget failed");
        }
        widget = sizeBox;
        panelHost = "viewport";
        log("attached to viewport");
    }
    widget.SetVisibility(UE.ESlateVisibility.Collapsed);
    refresh();
}

// ---- 外观页嵌入面板 -----------------------------------------------------
// 在 角色 > 外观 页里，把面板贴到 DetailText 下方，跟随文本尺寸自动布局。

function safeParentOf(item) {
    try {
        return item.GetParent();
    }
    catch (_) {
        return null;
    }
}

function safeFullNameOf(item) {
    try {
        return item.GetFullName();
    }
    catch (_) {
        return widgetName(item);
    }
}

function canHostOverlay(item) {
    return !!item && typeof item.AddChildToOverlay === "function";
}

function chainVisible(item) {
    let current = item;
    for (let i = 0; i < 12 && current; i++) {
        let vis = null;
        try {
            vis = Number(current.GetVisibility());
        }
        catch (_) {
            return false;
        }
        if (vis === 1 || vis === 2) {
            return false;
        }
        current = safeParentOf(current);
    }
    return true;
}

function geometryRectOf(item) {
    if (!item) {
        return null;
    }
    const UE = require("ue");
    const fns = ["GetCachedGeometry", "GetTickSpaceGeometry", "GetPaintSpaceGeometry"];
    for (const fn of fns) {
        try {
            if (typeof item[fn] !== "function") {
                continue;
            }
            const geometry = item[fn]();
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
                };
            }
        }
        catch (_) {
            // 尝试下一个
        }
    }
    return null;
}

function findNamedIn(root, name, limit) {
    let found = null;
    walkWidgets(root, (item) => {
        try {
            if (item.GetName() === name) {
                found = item;
                return false;
            }
        }
        catch (_) {
            // ignore
        }
        return true;
    }, limit || 2000);
    return found;
}

function describeAppearanceWidget(UE, widget) {
    if (!widget) {
        return null;
    }
    let description = null;
    try {
        description = widget.W_UnifiedTextDescription || null;
    }
    catch (_) {
        description = null;
    }
    if (!description) {
        description = findNamedIn(widget, "W_UnifiedTextDescription");
    }
    if (!description) {
        return null;
    }
    let detail = null;
    try {
        detail = description.DetailText || null;
    }
    catch (_) {
        detail = null;
    }
    if (!detail) {
        detail = findNamedIn(description, "DetailText");
    }
    if (!detail) {
        return null;
    }
    return { appearance: widget, description, detail };
}

function findActiveAppearance(UE, pc) {
    const cls = UE.Class.Load(
        "/Game/PBZContent/UI/UINew/System/Character/W_Appearance_V2.W_Appearance_V2_C");
    if (!cls) {
        return null;
    }
    const puerts = require("puerts");
    const ref = puerts.$ref(null);
    UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
    const arr = puerts.$unref(ref);
    if (!arr || typeof arr.Num !== "function" || arr.Num() === 0) {
        return null;
    }
    let best = null;
    let bestArea = 0;
    for (let i = 0; i < arr.Num(); i++) {
        const item = arr.Get(i);
        if (!item) {
            continue;
        }
        let size = null;
        try {
            const s = item.GetDesiredSize();
            size = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            size = null;
        }
        if (!size || !(size.x > 0) || !(size.y > 0) || !chainVisible(item)) {
            continue;
        }
        const area = size.x * size.y;
        if (area > bestArea) {
            bestArea = area;
            best = item;
        }
    }
    if (!best) {
        return null;
    }
    return describeAppearanceWidget(UE, best);
}

function ancestorOverlaysOf(item, stopAt) {
    const out = [];
    let current = safeParentOf(item);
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
        current = safeParentOf(current);
    }
    return out;
}

function pickOverlayFor(overlays, rect) {
    let best = null;
    let bestArea = Infinity;
    for (const item of overlays) {
        const r = item.rect;
        const contains = rect.x >= r.x - 1 && rect.y >= r.y - 1
            && rect.x + rect.w <= r.x + r.w + 1 && rect.y + rect.h <= r.y + r.h + 1;
        if (!contains) {
            continue;
        }
        const area = r.w * r.h;
        if (area < bestArea) {
            bestArea = area;
            best = item;
        }
    }
    return best;
}

// 找标题和正文之间的官方细分隔线控件，拿它的 brush 给属性表复用。
function findSeparatorLineTemplate(description, titleRect, detailRect) {
    if (!description || !titleRect || !detailRect) {
        return null;
    }
    const titleBottom = titleRect.y + titleRect.h;
    let best = null;
    let bestWidth = 0;
    walkWidgets(description, (item) => {
        const cls = widgetClassName(item);
        if (cls.indexOf("Image") < 0 && cls.indexOf("Border") < 0) {
            return true;
        }
        let size = null;
        try {
            const s = item.GetDesiredSize();
            size = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            size = null;
        }
        if (!size || size.x < 100 || size.y > 8) {
            return true;
        }
        const rect = geometryRectOf(item);
        if (!rect) {
            return true;
        }
        if (rect.y < titleBottom - 6 || rect.y > detailRect.y + 6) {
            return true;
        }
        if (rect.x + rect.w < detailRect.x || rect.x > detailRect.x + detailRect.w) {
            return true;
        }
        if (rect.w > bestWidth) {
            bestWidth = rect.w;
            best = { widget: item, rect, cls };
        }
        return true;
    }, 1500);
    return best;
}

function embedWidgetAlive() {
    if (!embedWidget) {
        return false;
    }
    try {
        embedWidget.GetVisibility();
        return true;
    }
    catch (_) {
        return false;
    }
}

function debugOutlineAlive() {
    if (!debugOutline) {
        return false;
    }
    try {
        debugOutline.GetVisibility();
        return true;
    }
    catch (_) {
        return false;
    }
}

function removeDebugOutline() {
    if (debugOutline) {
        try {
            if (typeof debugOutline.RemoveFromParent === "function") {
                debugOutline.RemoveFromParent();
            }
        }
        catch (_) {
            // ignore
        }
    }
    debugOutline = null;
    debugOutlineSig = "";
}

// 在 canvas 上给找到的官方线条控件画调试边框，跟随 debugStyle 显隐。
function ensureDebugOutline(UE, canvas, canvasName, template, cr, sx, sy) {
    if (!template) {
        removeDebugOutline();
        return;
    }
    const localX = (template.rect.x - cr.x) / (sx || 1);
    const localY = (template.rect.y - cr.y) / (sy || 1);
    const width = template.rect.w / (sx || 1);
    const height = template.rect.h / (sy || 1);
    const sig = canvasName + "@" + localX.toFixed(1) + "," + localY.toFixed(1)
        + "," + width.toFixed(1) + "x" + height.toFixed(1);
    if (!debugOutlineAlive() || sig !== debugOutlineSig) {
        removeDebugOutline();
        const outline = makeRectOutline(UE, width, height, [1.0, 1.0, 0.0]);
        const slot = canvas.AddChildToOverlay(outline);
        if (!slot) {
            return;
        }
        try {
            slot.SetHorizontalAlignment(1);
            slot.SetVerticalAlignment(1);
            slot.SetPadding(new UE.Margin(0, 0, 0, 0));
            slot.SetZOrder(2600);
        }
        catch (_) {
            // ignore
        }
        try {
            outline.SetRenderTranslation(new UE.Vector2D(localX, localY));
        }
        catch (_) {
            // ignore
        }
        debugOutline = outline;
        debugOutlineSig = sig;
        log("debug outline line=" + describeWidget(template.widget)
            + " local=" + localX.toFixed(1) + "," + localY.toFixed(1)
            + " size=" + width.toFixed(1) + "x" + height.toFixed(1));
    }
    try {
        debugOutline.SetVisibility(debugStyle ? 4 : 1);
    }
    catch (_) {
        // ignore
    }
}

function removeEmbeddedWidget() {
    if (embedWidget) {
        try {
            if (embedHost && typeof embedHost.RemoveChild === "function") {
                embedHost.RemoveChild(embedWidget);
            }
        }
        catch (_) {
            // ignore
        }
        try {
            if (typeof embedWidget.RemoveFromParent === "function") {
                embedWidget.RemoveFromParent();
            }
        }
        catch (_) {
            // ignore
        }
    }
    embedWidget = null;
    embedSlot = null;
    embedHost = null;
    embedHostName = "";
    embeddedRows = [];
    embedLineSlots = [];
    embedWidth = 0;
    embedPosSig = "";
    embedLineGap = 0;
    embedLabelGap = 0;
    embedBg = null;
    embedLineTemplate = "";
}

function ensureEmbeddedPanel(appearanceOverride) {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc && !appearanceOverride) {
            return;
        }
        const found = appearanceOverride
            ? describeAppearanceWidget(UE, appearanceOverride)
            : findActiveAppearance(UE, pc);
        if (!found) {
            if (embedActive) {
                log("embed: no appearance found");
            }
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            return;
        }
        let appearanceSize = null;
        try {
            const s = found.appearance.GetDesiredSize();
            appearanceSize = { x: Number(s.X), y: Number(s.Y) };
        }
        catch (_) {
            appearanceSize = null;
        }
        if (!appearanceSize || !(appearanceSize.x > 0) || !(appearanceSize.y > 0)) {
            if (embedActive) {
                log("embed: appearance size 0");
            }
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            return;
        }
        if (!chainVisible(found.appearance)) {
            if (embedActive) {
                log("embed: appearance hidden");
            }
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            return;
        }
        const detailRect = geometryRectOf(found.detail);
        if (!detailRect) {
            return;
        }
        let titleRect = null;
        try {
            titleRect = geometryRectOf(found.description.ItemNameText);
        }
        catch (_) {
            titleRect = null;
        }
        let gap = 0;
        if (titleRect) {
            gap = detailRect.y - (titleRect.y + titleRect.h);
        }
        const margin = Math.max(EMBED_MIN_GAP, gap * EMBED_GAP_RATIO);
        const targetAbsY = detailRect.y + detailRect.h + margin;

        const overlays = ancestorOverlaysOf(found.description, found.appearance);
        const canvasEntry = pickOverlayFor(overlays, detailRect);
        if (!canvasEntry) {
            log("embed: no containing overlay");
            return;
        }
        const canvas = canvasEntry.widget;
        const cr = canvasEntry.rect;
        const sx = cr.localW > 0 ? cr.w / cr.localW : 1;
        const sy = cr.localH > 0 ? cr.h / cr.localH : 1;
        const localX = (detailRect.x - cr.x) / (sx || 1);
        const localY = (targetAbsY - cr.y) / (sy || 1);
        const width = detailRect.w / (sx || 1);
        if (!isFinite(localX) || !isFinite(localY) || !(width > 0)) {
            return;
        }
        const lineGap = Math.max(EMBED_MIN_GAP, gap * EMBED_GAP_RATIO) / (sy || 1);
        // "属性" 到第一根线的距离 = "外观" 到服装名称的距离。
        let labelGap = 6;
        try {
            const typeRect = geometryRectOf(found.description.ItemTypeText);
            if (typeRect && titleRect) {
                const labelGapAbs = titleRect.y - (typeRect.y + typeRect.h);
                if (isFinite(labelGapAbs) && labelGapAbs > 0) {
                    labelGap = labelGapAbs / (sy || 1);
                }
            }
        }
        catch (_) {
            // ignore
        }
        const panelWidth = width + EMBED_PAD_X * 2;
        const panelLocalX = localX - EMBED_PAD_X;
        const panelLocalY = localY - EMBED_PAD_Y;
        const template = findSeparatorLineTemplate(found.description, titleRect, detailRect);
        const templateName = template ? safeFullNameOf(template.widget) : "";
        const lineHeight = template ? Math.max(1, template.rect.h / (sy || 1)) : 1;

        if (!hudFontObject) {
            try {
                hudFontObject = loadGameFont(UE);
            }
            catch (_) {
                // ignore
            }
        }
        if (!hudFont) {
            try {
                const hud = UE.PBZHUDLayout.GetHUDLayout(pc || gameInstance);
                hudFont = scanHud(hud).font;
            }
            catch (_) {
                // ignore
            }
        }

        const canvasName = safeFullNameOf(canvas);
        ensureDebugOutline(UE, canvas, canvasName, template, cr, sx, sy);
        const needRebuild = !embedWidgetAlive() || embedHostName !== canvasName
            || templateName !== embedLineTemplate;
        if (needRebuild) {
            removeEmbeddedWidget();
            let titleSource = null;
            try {
                titleSource = found.description.ItemTypeText || null;
            }
            catch (_) {
                titleSource = null;
            }
            const built = buildEmbeddedPanel(UE, panelWidth, titleSource, lineGap,
                template ? template.widget : null, lineHeight, labelGap);
            embedWidget = built.sizeBox;
            embeddedRows = built.rows;
            embedLineSlots = built.lineSlots;
            embedBg = built.bg;
            embedHost = canvas;
            embedHostName = canvasName;
            embedSlot = canvas.AddChildToOverlay(embedWidget);
            if (!embedSlot) {
                log("embed: slot=null");
                removeEmbeddedWidget();
                return;
            }
            try {
                // 1 = Left/Top，0 会被当成 Fill 拉满画布。
                embedSlot.SetHorizontalAlignment(1);
                embedSlot.SetVerticalAlignment(1);
                embedSlot.SetPadding(new UE.Margin(0, 0, 0, 0));
                embedSlot.SetZOrder(2500);
            }
            catch (_) {
                // ignore
            }
            embedWidth = panelWidth;
            embedLineGap = lineGap;
            embedLabelGap = labelGap;
            embedLineTemplate = templateName;
            embedPosSig = "";
            refresh();
            log("embed: built host=" + describeWidget(canvas)
                + " width=" + panelWidth.toFixed(1) + " lineGap=" + lineGap.toFixed(1)
                + " labelGap=" + labelGap.toFixed(1)
                + " margin=" + margin.toFixed(1)
                + " lineTemplate=" + (template
                    ? template.cls + ":" + widgetName(template.widget)
                        + " h=" + lineHeight.toFixed(1)
                    : "none"));
        }
        if (Math.abs(lineGap - embedLineGap) > 0.5
            || Math.abs(labelGap - embedLabelGap) > 0.5) {
            try {
                if (embedLineSlots.length > 0) {
                    embedLineSlots[0].SetPadding(new UE.Margin(0, labelGap, 0, lineGap));
                    for (let i = 1; i < embedLineSlots.length; i++) {
                        embedLineSlots[i].SetPadding(new UE.Margin(0, lineGap, 0, lineGap));
                    }
                }
                embedLineGap = lineGap;
                embedLabelGap = labelGap;
            }
            catch (_) {
                // ignore
            }
        }
        if (Math.abs(panelWidth - embedWidth) > 0.5) {
            try {
                embedWidget.SetWidthOverride(panelWidth);
                embedWidth = panelWidth;
            }
            catch (_) {
                // ignore
            }
        }
        const sig = panelLocalX.toFixed(1) + "," + panelLocalY.toFixed(1);
        if (sig !== embedPosSig) {
            try {
                embedWidget.SetRenderTranslation(new UE.Vector2D(panelLocalX, panelLocalY));
            }
            catch (_) {
                // ignore
            }
            embedPosSig = sig;
        }
        try {
            embedWidget.SetVisibility(0);
        }
        catch (_) {
            // ignore
        }
        embedActive = true;
    }
    catch (error) {
        log("embed failed: " + error);
    }
}

function handleAppearanceKey(event) {
    try {
        const UE = require("ue");
        const key = UE.KismetInputLibrary.GetKey(event).KeyName.toString();
        if (key === DEBUG_KEY) {
            const now = Date.now();
            // 同一帧里可能有多个控件都收到 F8，去重成一次切换。
            if (now - lastDebugKeyAt < 250) {
                return true;
            }
            lastDebugKeyAt = now;
            debugStyle = !debugStyle;
            applyDebugStyle();
            log("debug style " + (debugStyle ? "on" : "off") + " (hook)");
            return true;
        }
    }
    catch (error) {
        log("key hook failed: " + error);
    }
    return false;
}

function onDebugInput() {
    debugStyle = !debugStyle;
    applyDebugStyle();
    log("debug style " + (debugStyle ? "on" : "off") + " (input bar)");
}

// 用游戏自己的输入条加一个“O 调试”的可见条目 + 回调。
function ensureDebugInputEntry(host) {
    if (!host || typeof host.BroadcastInputWidget !== "function") {
        log("input bar: BroadcastInputWidget missing");
        return;
    }
    const hostName = safeFullNameOf(host);
    if (debugInputHostName === hostName) {
        return;
    }
    try {
        const UE = require("ue");
        const text = UE.KismetTextLibrary.Conv_StringToText("调试");
        host.BroadcastInputWidget(true, text, "OpenDebugInStartMenu", 77, onDebugInput);
        debugInputHostName = hostName;
        debugInputHost = host;
        log("input bar: debug entry added");
    }
    catch (error) {
        log("input bar: add failed: " + error);
    }
}

function removeDebugInputEntry(host) {
    const target = host || debugInputHost;
    if (!target || !debugInputHostName) {
        return;
    }
    try {
        const UE = require("ue");
        const text = UE.KismetTextLibrary.Conv_StringToText("调试");
        target.BroadcastInputWidget(false, text, "OpenDebugInStartMenu", 77, onDebugInput);
        log("input bar: debug entry removed");
    }
    catch (error) {
        log("input bar: remove failed: " + error);
    }
    debugInputHostName = "";
    debugInputHost = null;
}

function makeInputDelegate(callback) {
    try {
        const UE = require("ue");
        if (UE.$Delegate) {
            const delegate = new UE.$Delegate();
            if (delegate && typeof delegate.Bind === "function") {
                delegate.Bind(callback);
                return delegate;
            }
        }
    }
    catch (_) {
        // 退回直接传函数
    }
    return callback;
}

function findSystembase() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.Class.Load(
            "/Game/PBZContent/UI/UINew/System/W_Systembase.W_Systembase_C");
        if (!pc || !cls) {
            return null;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const count = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        let fallback = null;
        let characterFallback = null;
        for (let i = 0; i < count; i++) {
            const base = arr.Get(i);
            if (!base) {
                continue;
            }
            if (!fallback) {
                fallback = base;
            }
            const bar = findActionBarIn(base);
            let barSize = 0;
            if (bar) {
                try {
                    const s = bar.GetDesiredSize();
                    barSize = Number(s.X) * Number(s.Y);
                }
                catch (_) {
                    barSize = 0;
                }
            }
            let sizeText = "?";
            try {
                const s = base.GetDesiredSize();
                sizeText = Number(s.X) + "x" + Number(s.Y);
            }
            catch (_) {
                // ignore
            }
            log("systembase candidate[" + i + "] " + widgetName(base)
                + " size=" + sizeText + " bar=" + (bar ? "yes" : "no")
                + " barSize=" + barSize);
            if (bar && barSize > 0) {
                return base;
            }
            let character = null;
            try {
                character = base.WB_CharacterV5 || null;
            }
            catch (_) {
                character = null;
            }
            if (character && chainVisible(character)) {
                characterFallback = base;
            }
        }
        return characterFallback || fallback;
    }
    catch (error) {
        log("systembase find failed: " + error);
        return null;
    }
}

function findActionBarIn(root) {
    let found = null;
    try {
        walkWidgets(root, (item) => {
            if (widgetClassName(item).indexOf("PBZActionBar") >= 0) {
                found = item;
                return false;
            }
            return true;
        }, 1400);
    }
    catch (_) {
        found = null;
    }
    return found;
}

function ensureSystembaseInput() {
    const base = findSystembase();
    if (!base) {
        log("systembase input: no systembase");
        return;
    }
    hookSystembaseClass(base);
    if (systembaseInputActive && systembaseInputHost) {
        let oldName = "";
        let newName = "";
        try {
            oldName = safeFullNameOf(systembaseInputHost);
            newName = safeFullNameOf(base);
        }
        catch (_) {
            oldName = "";
            newName = "";
        }
        if (oldName && oldName === newName) {
            scheduleActionBarText(base);
            return;
        }
        // 系统菜单被销毁重建，旧条目已不存在。
        systembaseInputActive = false;
        systembaseInputHost = null;
    }
    try {
        const UE = require("ue");
        const text = UE.KismetTextLibrary.Conv_StringToText("调试");
        base.ChangeInputAndRegisterKey(true, text, "OpenDebugInStartMenu", 2,
            makeInputDelegate(onDebugInput));
        systembaseInputActive = true;
        systembaseInputHost = base;
        log("systembase input: added");
        hookSystembaseBar(base);
        setTimeout(() => {
            logActionBarEntries(base);
            setActionBarEntryText(base, "OpenDebugInStartMenu", "调试");
        }, 250);
    }
    catch (error) {
        log("systembase input: add failed: " + error);
    }
}

function hookSystembaseClass(base) {
    let proto = null;
    try {
        proto = Object.getPrototypeOf(base);
    }
    catch (_) {
        proto = null;
    }
    if (!proto || proto.__pbzLaiyuanClassHooked) {
        return;
    }
    const patch = (name) => {
        try {
            const orig = proto[name];
            if (typeof orig !== "function") {
                return;
            }
            proto[name] = function (...args) {
                const result = orig.apply(this, args);
                try {
                    setTimeout(() => ensureSystembaseInput(), 0);
                }
                catch (_) {
                    // ignore
                }
                return result;
            };
            systembaseClassHooks.push({ proto, name, orig });
            log("systembase class hook: " + name);
        }
        catch (error) {
            log("systembase class hook " + name + " failed: " + error);
        }
    };
    patch("BP_OnActivated");
    patch("Construct");
    proto.__pbzLaiyuanClassHooked = true;
    systembaseClassProto = proto;
}

function setActionBarEntryText(base, rowName, displayText) {
    try {
        const UE = require("ue");
        const bar = findActionBarIn(base);
        if (!bar) {
            log("actionbar text: bar not found");
            return;
        }
        const entries = bar.GetAllEntries();
        const total = entries && typeof entries.Num === "function" ? Number(entries.Num()) : 0;
        for (let i = 0; i < total; i++) {
            const entry = entries.Get(i);
            if (!entry) {
                continue;
            }
            let row = "";
            try {
                row = entry.InputActionRowName || "";
            }
            catch (_) {
                row = "";
            }
            if (row !== rowName) {
                continue;
            }
            const text = UE.KismetTextLibrary.Conv_StringToText(displayText);
            try {
                entry.DisplayText = text;
            }
            catch (_) {
                // ignore
            }
            try {
                if (entry.RichText && typeof entry.RichText.SetPBZFormatText === "function") {
                    entry.RichText.SetPBZFormatText(text);
                }
            }
            catch (_) {
                // ignore
            }
            log("actionbar text: set " + rowName + " -> " + displayText);
        }
    }
    catch (error) {
        log("actionbar text failed: " + error);
    }
}

function refreshSystembaseInput(base) {
    if (!base || systembaseRefreshing) {
        return;
    }
    systembaseRefreshing = true;
    try {
        const UE = require("ue");
        const row = "OpenDebugInStartMenu";
        const text = UE.KismetTextLibrary.Conv_StringToText("调试");
        const delegate = makeInputDelegate(onDebugInput);
        try {
            base.ChangeInputAndRegisterKey(false, text, row, 2, delegate);
        }
        catch (_) {
            // ignore
        }
        try {
            base.ChangeInputAndRegisterKey(true, text, row, 2, delegate);
        }
        catch (error) {
            log("systembase refresh failed: " + error);
        }
        setTimeout(() => {
            setActionBarEntryText(base, row, "调试");
            systembaseRefreshing = false;
        }, 80);
    }
    catch (error) {
        systembaseRefreshing = false;
        log("systembase refresh outer failed: " + error);
    }
}

function hookSystembaseBar(base) {
    if (!base) {
        return;
    }
    try {
        const bar = findActionBarIn(base);
        if (bar && !bar.__pbzLaiyuanHooked) {
            bar.OnActionBarUpdated.Add(() => {
                scheduleActionBarText(base);
            });
            bar.__pbzLaiyuanHooked = true;
            log("actionbar hook: OnActionBarUpdated");
        }
    }
    catch (error) {
        log("actionbar hook failed: " + error);
    }
    try {
        const tabList = base.TabList;
        if (tabList && tabList.OnTabSwitched && !tabList.__pbzLaiyuanHooked) {
            tabList.OnTabSwitched.Add(() => {
                scheduleActionBarText(base);
            });
            tabList.__pbzLaiyuanHooked = true;
            log("tablist hook: OnTabSwitched");
        }
    }
    catch (error) {
        log("tablist hook failed: " + error);
    }
}

function scheduleActionBarText(base) {
    if (actionBarTextTimer !== null) {
        clearTimeout(actionBarTextTimer);
    }
    actionBarTextTimer = setTimeout(() => {
        actionBarTextTimer = null;
        setActionBarEntryText(systembaseInputHost || base,
            "OpenDebugInStartMenu", "调试");
    }, 120);
}

function logActionBarEntries(base) {
    try {
        const UE = require("ue");
        const bar = findActionBarIn(base);
        if (!bar) {
            log("actionbar probe: bar not found");
            return;
        }
        const entries = bar.GetAllEntries();
        const total = entries && typeof entries.Num === "function" ? Number(entries.Num()) : 0;
        log("actionbar probe: entries=" + total);
        for (let i = 0; i < total; i++) {
            const entry = entries.Get(i);
            if (!entry) {
                continue;
            }
            let row = "";
            try {
                row = entry.InputActionRowName || "";
            }
            catch (_) {
                row = "";
            }
            let text = "";
            try {
                if (entry.DisplayText) {
                    text = UE.KismetTextLibrary.Conv_TextToString(entry.DisplayText);
                }
            }
            catch (_) {
                text = "";
            }
            let size = "?";
            try {
                const s = entry.GetDesiredSize();
                size = Number(s.X) + "x" + Number(s.Y);
            }
            catch (_) {
                // ignore
            }
            let vis = "?";
            try {
                vis = entry.GetVisibility();
            }
            catch (_) {
                // ignore
            }
            log("actionbar entry[" + i + "] " + widgetClassName(entry) + ":"
                + widgetName(entry) + " row=" + row + " text=\"" + text + "\""
                + " size=" + size + " vis=" + vis);
        }
    }
    catch (error) {
        log("actionbar probe failed: " + error);
    }
}

function removeSystembaseInput() {
    if (!systembaseInputActive) {
        return;
    }
    const base = systembaseInputHost;
    try {
        const UE = require("ue");
        const text = UE.KismetTextLibrary.Conv_StringToText("调试");
        base.ChangeInputAndRegisterKey(false, text, "OpenDebugInStartMenu", 2,
            makeInputDelegate(onDebugInput));
        log("systembase input: removed");
    }
    catch (error) {
        log("systembase input: remove failed: " + error);
    }
    systembaseInputActive = false;
    systembaseInputHost = null;
}

// 只做一次延迟合并，避免 Tick 每帧重复构建。
function ensureEmbeddedSoon(widget, delayMs) {
    if (embedScheduled !== null) {
        return;
    }
    embedScheduled = setTimeout(() => {
        embedScheduled = null;
        try {
            ensureEmbeddedPanel(widget);
        }
        catch (error) {
            log("embedded refresh failed: " + error);
        }
    }, delayMs || 0);
}

function logObjectProbe(label, obj) {
    if (!obj) {
        log(label + ": null");
        return;
    }
    const names = ["OnPreviewKeyDown", "OnKeyDown", "OnKeyUp", "Tick",
        "BP_InitWidget", "BP_FirstInitWidget", "BackInput", "SetFocus",
        "HasAnyUserFocus", "updateUnifiedText", "Construct", "Destruct"];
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
                    .filter((k) => /Key|Input|Focus|Tick|Init|Destruct|Activate|Open|Close|Unified|Back/i.test(k));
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

function getHostAppearance(host) {
    try {
        return host && host.W_Appearance_V2 ? host.W_Appearance_V2 : null;
    }
    catch (_) {
        return null;
    }
}

function isHostAppearanceActive(host) {
    const appearance = getHostAppearance(host);
    if (!appearance) {
        return false;
    }
    let size = null;
    try {
        const s = appearance.GetDesiredSize();
        size = { x: Number(s.X), y: Number(s.Y) };
    }
    catch (_) {
        size = null;
    }
    if (!size || !(size.x > 0) || !(size.y > 0)) {
        return false;
    }
    if (!chainVisible(appearance)) {
        return false;
    }
    try {
        const switcher = host.WidgetSwitcher_31;
        if (switcher && typeof switcher.GetActiveWidget === "function") {
            const active = switcher.GetActiveWidget();
            if (active) {
                return safeFullNameOf(active) === safeFullNameOf(appearance);
            }
        }
    }
    catch (_) {
        // fall through
    }
    return true;
}

function isHostEquipmentActive(host) {
    let equipment = null;
    try {
        equipment = host && host.WB_Character_V4 ? host.WB_Character_V4 : null;
    }
    catch (_) {
        equipment = null;
    }
    if (!equipment) {
        return false;
    }
    let size = null;
    try {
        const s = equipment.GetDesiredSize();
        size = { x: Number(s.X), y: Number(s.Y) };
    }
    catch (_) {
        size = null;
    }
    if (!size || !(size.x > 0) || !(size.y > 0)) {
        return false;
    }
    if (!chainVisible(equipment)) {
        return false;
    }
    try {
        const switcher = host.WidgetSwitcher_31;
        if (switcher && typeof switcher.GetActiveWidget === "function") {
            const active = switcher.GetActiveWidget();
            if (active) {
                return safeFullNameOf(active) === safeFullNameOf(equipment);
            }
        }
    }
    catch (_) {
        // fall through
    }
    return true;
}

function findCharacterHost() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.Class.Load(
            "/Game/PBZContent/UI/UINew/System/Character/WB_CharacterV5.WB_CharacterV5_C");
        if (!pc || !cls) {
            return null;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const count = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        let fallback = null;
        for (let i = 0; i < count; i++) {
            const host = arr.Get(i);
            if (!host) {
                continue;
            }
            if (!fallback) {
                fallback = host;
            }
            if (isHostAppearanceActive(host)) {
                return host;
            }
        }
        return fallback;
    }
    catch (error) {
        log("find character host failed: " + error);
        return null;
    }
}

function patchCharacterHostProto(host) {
    if (!host) {
        return false;
    }
    let target = null;
    let depth = 0;
    let proto = null;
    try {
        proto = Object.getPrototypeOf(host);
    }
    catch (_) {
        proto = null;
    }
    for (let d = 0; d < 6 && proto; d++) {
        let own = [];
        try {
            own = Object.getOwnPropertyNames(proto);
        }
        catch (_) {
            own = [];
        }
        if (own.indexOf("OnKeyDown") >= 0) {
            target = proto;
            depth = d;
            break;
        }
        try {
            proto = Object.getPrototypeOf(proto);
        }
        catch (_) {
            proto = null;
        }
    }
    if (!target) {
        try {
            target = Object.getPrototypeOf(host);
        }
        catch (_) {
            target = null;
        }
    }
    if (!target) {
        log("character hook: proto missing");
        return false;
    }
    if (target.__pbzLaiyuanHostPatched) {
        characterHostProto = target;
        return true;
    }
    const UE = require("ue");
    const patch = (name, factory) => {
        try {
            if (typeof target[name] !== "function") {
                return false;
            }
            const orig = target[name];
            target[name] = factory(orig);
            characterHostHooks.push({ proto: target, name, orig });
            log("character hook: " + name);
            return true;
        }
        catch (error) {
            log("character hook " + name + " failed: " + error);
            return false;
        }
    };
    patch("OnKeyDown", (orig) => function (geometry, event) {
        try {
            if (this && this.__pbzLaiyuanHost && handleAppearanceKey(event)) {
                return UE.WidgetBlueprintLibrary.Handled();
            }
        }
        catch (_) {
            // ignore
        }
        return orig.call(this, geometry, event);
    });
    patch("Tick", (orig) => function (...args) {
        const result = orig.apply(this, args);
        try {
            if (this && this.__pbzLaiyuanHost) {
                ensureHostVisible(this);
            }
        }
        catch (_) {
            // ignore
        }
        return result;
    });
    const initPatch = (orig) => function (...args) {
        const result = orig.apply(this, args);
        try {
            setupCharacterHost(this);
        }
        catch (_) {
            // ignore
        }
        return result;
    };
    patch("BP_InitWidget", initPatch);
    patch("BP_FirstInitWidget", initPatch);
    patch("Construct", initPatch);
    patch("Destruct", (orig) => function (...args) {
        try {
            removeDebugInputEntry(this);
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            log("character destruct: removed embed");
        }
        catch (_) {
            // ignore
        }
        return orig.apply(this, args);
    });
    patch("FinishCurrentWidget", (orig) => function (...args) {
        try {
            removeDebugInputEntry(this);
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            activeHostName = "";
            log("character finish: removed embed");
        }
        catch (_) {
            // ignore
        }
        return orig.apply(this, args);
    });
    patch("BackInput", (orig) => function (...args) {
        try {
            removeDebugInputEntry(this);
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            activeHostName = "";
            log("character back: removed embed");
        }
        catch (_) {
            // ignore
        }
        return orig.apply(this, args);
    });
    target.__pbzLaiyuanHostPatched = true;
    characterHostProto = target;
    log("character hook: installed depth=" + depth);
    return true;
}

function ensureHostVisible(host) {
    const appearance = getHostAppearance(host);
    if (!appearance) {
        return;
    }
    const hostName = safeFullNameOf(host);
    const appearanceActive = isHostAppearanceActive(host);
    const equipmentActive = isHostEquipmentActive(host);
    if (!appearanceActive && !equipmentActive) {
        if (activeHostName && activeHostName === hostName) {
            activeHostName = "";
            removeDebugInputEntry(host);
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            log("character: appearance inactive, removed embed");
        }
        return;
    }
    activeHostName = hostName;
    try {
        ensureSystembaseInput();
    }
    catch (error) {
        log("systembase input setup failed: " + error);
    }
    try {
        let focused = false;
        try {
            focused = (typeof host.HasAnyUserFocus === "function" && host.HasAnyUserFocus())
                || (typeof host.HasFocusedDescendants === "function" && host.HasFocusedDescendants());
        }
        catch (_) {
            focused = false;
        }
        if (!focused) {
            if (typeof host.SetIsFocusable === "function") {
                host.SetIsFocusable(true);
            }
            host.SetFocus();
            log("character focus: set");
        }
    }
    catch (error) {
        log("character focus failed: " + error);
    }
    if (appearanceActive) {
        installAppearanceClass(appearance);
    }
}

function setupCharacterHost(host) {
    if (!host) {
        return;
    }
    try {
        host.__pbzLaiyuanHost = true;
    }
    catch (_) {
        // ignore
    }
    // 即使当前不在外观 Tab，也先装好外观类 hook，切过去时 Tick/BP_Init 才能触发。
    const appearance = getHostAppearance(host);
    if (appearance) {
        try {
            patchAppearanceClassProto(appearance);
            appearance.__pbzLaiyuanAppearance = true;
        }
        catch (error) {
            log("appearance class prep failed: " + error);
        }
    }
    try {
        ensureSystembaseInput();
    }
    catch (error) {
        log("systembase input from host failed: " + error);
    }
    ensureHostVisible(host);
}

function setupAllCharacterHosts() {
    try {
        const UE = require("ue");
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.Class.Load(
            "/Game/PBZContent/UI/UINew/System/Character/WB_CharacterV5.WB_CharacterV5_C");
        if (!pc || !cls) {
            return;
        }
        const puerts = require("puerts");
        const ref = puerts.$ref(null);
        UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
        const arr = puerts.$unref(ref);
        const count = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
        for (let i = 0; i < count; i++) {
            const host = arr.Get(i);
            if (host) {
                setupCharacterHost(host);
            }
        }
    }
    catch (error) {
        log("setup character hosts failed: " + error);
    }
}

// hook 角色外层 WB_CharacterV5_C 的 JS 原型（F8 与页面生命周期）。
function hookCharacterHost() {
    const host = findCharacterHost();
    if (!host) {
        if (characterHostDiscovery === null) {
            let attempts = 0;
            log("character hook: waiting for host (bounded discovery)");
            characterHostDiscovery = setInterval(() => {
                attempts++;
                const found = findCharacterHost();
                if (found) {
                    clearInterval(characterHostDiscovery);
                    characterHostDiscovery = null;
                    patchCharacterHostProto(found);
                    setupAllCharacterHosts();
                    log("character hook: discovered after " + attempts);
                }
                else if (attempts >= 600) {
                    clearInterval(characterHostDiscovery);
                    characterHostDiscovery = null;
                    log("character hook: discovery gave up");
                }
            }, 1000);
        }
        return false;
    }
    patchCharacterHostProto(host);
    setupAllCharacterHosts();
    return true;
}

function installAppearanceInstance(widget) {
    if (!widget) {
        return;
    }
    let installed = false;
    try {
        installed = !!widget.__pbzLaiyuanInstalled;
    }
    catch (_) {
        installed = false;
    }
    if (installed) {
        return;
    }
    try {
        widget.__pbzLaiyuanInstalled = true;
    }
    catch (_) {
        // ignore
    }
    appearanceInstance = widget;
    const UE = require("ue");
    const methods = ["OnPreviewKeyDown", "OnKeyDown", "OnKeyUp", "Tick",
        "BP_InitWidget", "BackInput", "SetFocus", "HasAnyUserFocus", "updateUnifiedText"];
    const present = [];
    for (const name of methods) {
        try {
            if (typeof widget[name] === "function") {
                present.push(name);
            }
        }
        catch (_) {
            // ignore
        }
    }
    log("appearance instance methods=[" + present.join(",") + "]");
    logObjectProbe("appearance instance", widget);
    try {
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        const cls = UE.Class.Load(
            "/Game/PBZContent/UI/UINew/System/Character/WB_CharacterV5.WB_CharacterV5_C");
        if (cls && pc) {
            const puerts = require("puerts");
            const ref = puerts.$ref(null);
            UE.WidgetBlueprintLibrary.GetAllWidgetsOfClass(pc, ref, cls, false);
            const arr = puerts.$unref(ref);
            const count = arr && typeof arr.Num === "function" ? Number(arr.Num()) : 0;
            for (let i = 0; i < count; i++) {
                const host = arr.Get(i);
                if (host) {
                    logObjectProbe("character host[" + i + "]", host);
                }
            }
        }
    }
    catch (error) {
        log("character host probe failed: " + error);
    }

    // 优先挂实例；没有就沿 JS 原型链找 OnPreviewKeyDown。
    let keyHooked = false;
    try {
        if (typeof widget.OnPreviewKeyDown === "function") {
            const orig = widget.OnPreviewKeyDown;
            widget.__pbzLaiyuanOrigPreview = orig;
            widget.OnPreviewKeyDown = function (geometry, event) {
                try {
                    if (handleAppearanceKey(event)) {
                        return UE.WidgetBlueprintLibrary.Handled();
                    }
                }
                catch (_) {
                    // ignore
                }
                return orig.call(this, geometry, event);
            };
            keyHooked = true;
            log("appearance key hook: instance OnPreviewKeyDown");
        }
    }
    catch (_) {
        keyHooked = false;
    }
    if (!keyHooked) {
        try {
            let proto = Object.getPrototypeOf(widget);
            for (let depth = 0; depth < 6 && proto; depth++) {
                let has = false;
                try {
                    has = typeof proto.OnPreviewKeyDown === "function";
                }
                catch (_) {
                    has = false;
                }
                if (has) {
                    const orig = proto.OnPreviewKeyDown;
                    appearanceKeyProto = proto;
                    appearanceKeyOrig = orig;
                    proto.OnPreviewKeyDown = function (geometry, event) {
                        try {
                            if (this && this.__pbzLaiyuanInstalled
                                && handleAppearanceKey(event)) {
                                return UE.WidgetBlueprintLibrary.Handled();
                            }
                        }
                        catch (_) {
                            // ignore
                        }
                        return orig.call(this, geometry, event);
                    };
                    keyHooked = true;
                    log("appearance key hook: prototype depth " + depth);
                    break;
                }
                try {
                    proto = Object.getPrototypeOf(proto);
                }
                catch (_) {
                    proto = null;
                }
            }
        }
        catch (_) {
            keyHooked = false;
        }
    }
    if (!keyHooked) {
        log("appearance key hook: OnPreviewKeyDown not found");
    }

    try {
        if (typeof widget.SetIsFocusable === "function") {
            widget.SetIsFocusable(true);
        }
        else {
            widget.bIsFocusable = true;
        }
        widget.SetFocus();
        log("appearance focus: set");
    }
    catch (error) {
        log("appearance focus failed: " + error);
    }
    ensureEmbeddedSoon(widget, 0);
}

function setupAppearanceWidget(widget) {
    if (!widget) {
        return;
    }
    try {
        widget.__pbzLaiyuanAppearance = true;
    }
    catch (_) {
        // ignore
    }
    try {
        ensureSystembaseInput();
    }
    catch (error) {
        log("systembase input setup failed: " + error);
    }
    let visible = false;
    try {
        const s = widget.GetDesiredSize();
        visible = Number(s.X) > 0 && Number(s.Y) > 0 && chainVisible(widget);
    }
    catch (_) {
        visible = false;
    }
    if (!visible) {
        ensureEmbeddedSoon(widget, 0);
        return;
    }
    let focused = false;
    try {
        focused = (typeof widget.HasAnyUserFocus === "function" && widget.HasAnyUserFocus())
            || (typeof widget.HasFocusedDescendants === "function" && widget.HasFocusedDescendants());
    }
    catch (_) {
        focused = false;
    }
    if (!focused) {
        try {
            if (typeof widget.SetIsFocusable === "function") {
                widget.SetIsFocusable(true);
            }
            widget.SetFocus();
            log("appearance focus: set");
        }
        catch (error) {
            log("appearance focus failed: " + error);
        }
    }
    ensureEmbeddedSoon(widget, 0);
}

// 给 W_Appearance_V2_C 自己的 JS 原型挂页面生命周期。
function patchAppearanceClassProto(widget) {
    if (!widget) {
        return false;
    }
    let proto = null;
    try {
        proto = Object.getPrototypeOf(widget);
    }
    catch (_) {
        proto = null;
    }
    if (!proto) {
        return false;
    }
    if (proto.__pbzLaiyuanAppearancePatched) {
        appearanceClassProto = proto;
        return true;
    }
    const UE = require("ue");
    const patch = (name, factory, addIfMissing) => {
        let orig = null;
        try {
            orig = proto[name];
        }
        catch (_) {
            orig = null;
        }
        if (typeof orig !== "function" && !addIfMissing) {
            return false;
        }
        try {
            proto[name] = factory(orig);
            appearanceClassHooks.push({
                proto,
                name,
                orig: typeof orig === "function" ? orig : null,
                added: typeof orig !== "function",
            });
            log("appearance class hook: " + name);
            return true;
        }
        catch (error) {
            log("appearance class hook " + name + " failed: " + error);
            return false;
        }
    };
    patch("Tick", (orig) => function (...args) {
        const result = orig ? orig.apply(this, args) : undefined;
        try {
            if (this && this.__pbzLaiyuanAppearance) {
                ensureEmbeddedSoon(this, 250);
            }
        }
        catch (_) {
            // ignore
        }
        return result;
    });
    patch("updateUnifiedText", (orig) => function (...args) {
        const result = orig ? orig.apply(this, args) : undefined;
        try {
            if (this && this.__pbzLaiyuanAppearance) {
                ensureEmbeddedSoon(this, 0);
            }
        }
        catch (_) {
            // ignore
        }
        return result;
    });
    const setup = (orig) => function (...args) {
        const result = orig ? orig.apply(this, args) : undefined;
        try {
            setupAppearanceWidget(this);
        }
        catch (_) {
            // ignore
        }
        return result;
    };
    patch("BP_InitWidget", setup);
    patch("BP_FirstInitWidget", setup);
    patch("Destruct", (orig) => function (...args) {
        try {
            removeEmbeddedWidget();
            removeDebugOutline();
            embedActive = false;
            activeHostName = "";
            log("appearance destruct: removed embed");
        }
        catch (_) {
            // ignore
        }
        return orig ? orig.apply(this, args) : undefined;
    });
    const keyPatch = (orig) => function (geometry, event) {
        try {
            if (this && this.__pbzLaiyuanAppearance && handleAppearanceKey(event)) {
                return UE.WidgetBlueprintLibrary.Handled();
            }
        }
        catch (_) {
            // ignore
        }
        return orig ? orig.call(this, geometry, event) : UE.WidgetBlueprintLibrary.Unhandled();
    };
    patch("OnKeyDown", keyPatch, true);
    patch("OnPreviewKeyDown", keyPatch, true);
    proto.__pbzLaiyuanAppearancePatched = true;
    appearanceClassProto = proto;
    log("appearance class hook: installed");
    return true;
}

function installAppearanceClass(widget) {
    if (!widget) {
        return;
    }
    patchAppearanceClassProto(widget);
    setupAppearanceWidget(widget);
}

// hook 游戏自己的外观 JS mixin，替代 setInterval 轮询。
function hookAppearanceMixin() {
    try {
        const mod = require("UI/Widget/Appearance");
        const P = mod && mod.AppearanceMixinInterface && mod.AppearanceMixinInterface.prototype;
        if (!P) {
            log("appearance hook: class missing");
            return false;
        }
        if (P.pbzLaiyuanHooked) {
            log("appearance hook: already installed");
            return true;
        }
        const hook = { prototype: P };
        const origInit = P.BP_InitWidget;
        if (typeof origInit === "function") {
            hook.origInit = origInit;
            P.BP_InitWidget = function (...args) {
                const result = origInit.apply(this, args);
                try {
                    installAppearanceInstance(this);
                }
                catch (error) {
                    log("appearance init failed: " + error);
                }
                return result;
            };
        }
        const origFirst = P.BP_FirstInitWidget;
        if (typeof origFirst === "function") {
            hook.origFirst = origFirst;
            P.BP_FirstInitWidget = function (...args) {
                const result = origFirst.apply(this, args);
                try {
                    installAppearanceInstance(this);
                }
                catch (_) {
                    // ignore
                }
                return result;
            };
        }
        const origUpdate = P.updateUnifiedText;
        if (typeof origUpdate === "function") {
            hook.origUpdate = origUpdate;
            P.updateUnifiedText = function (...args) {
                const result = origUpdate.apply(this, args);
                try {
                    if (this && this.__pbzLaiyuanInstalled) {
                        ensureEmbeddedSoon(this, 0);
                    }
                }
                catch (_) {
                    // ignore
                }
                return result;
            };
        }
        const origTick = P.Tick;
        if (typeof origTick === "function") {
            hook.origTick = origTick;
            P.Tick = function (...args) {
                const result = origTick.apply(this, args);
                try {
                    if (this) {
                        if (!this.__pbzLaiyuanInstalled) {
                            installAppearanceInstance(this);
                        }
                        ensureEmbeddedSoon(this, 250);
                    }
                }
                catch (_) {
                    // ignore
                }
                return result;
            };
        }
        const origDestruct = P.Destruct;
        if (typeof origDestruct === "function") {
            hook.origDestruct = origDestruct;
            P.Destruct = function (...args) {
                try {
                    removeEmbeddedWidget();
                    removeDebugOutline();
                    embedActive = false;
                    log("appearance destruct: removed embed");
                }
                catch (_) {
                    // ignore
                }
                return origDestruct.apply(this, args);
            };
        }
        P.pbzLaiyuanHooked = true;
        appearanceHook = hook;
        log("appearance hook: installed");

        // 已经打开的外观页不会再走 BP_InitWidget，补一次实例安装。
        try {
            const UE = require("ue");
            const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
            const found = findActiveAppearance(UE, pc);
            if (found) {
                installAppearanceInstance(found.appearance);
            }
        }
        catch (error) {
            log("appearance initial scan failed: " + error);
        }
        return true;
    }
    catch (error) {
        log("appearance hook failed: " + error);
        return false;
    }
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
            try {
                panelSlot.SetPadding(new UE.Margin(designLeft(UE), PANEL_TOP, 0, 0));
            }
            catch (_) {
                // 可选
            }
            refresh();
        }
        log(visible ? "shown" : "hidden");
    }
    catch (error) {
        log("toggle failed: " + error);
    }
}

function applyDebugStyle() {
    globalThis.pbzAppearanceDebug = !!debugStyle;
    if (typeof globalThis.pbzAppearanceDebugSink === "function") {
        globalThis.pbzAppearanceDebugSink(!!debugStyle);
    }
    if (embedBg) {
        try {
            // 4 = SelfHitTestInvisible, 1 = Collapsed
            embedBg.SetVisibility(debugStyle ? 4 : 1);
        }
        catch (_) {
            // ignore
        }
    }
    if (debugOutline) {
        try {
            debugOutline.SetVisibility(debugStyle ? 4 : 1);
        }
        catch (_) {
            // ignore
        }
    }
}

// F7 正常走 UserWidget.ListenForInputAction；只有事件绑定失败时才轮询保底。
// F8 由角色页/外观页的 OnPreviewKeyDown hook 与 hud-anchor-debug 独立处理。
function poll() {
    try {
        const UE = require("ue");
        if (!gameInstance) {
            gameInstance = require("puerts").argv.getByName("GameInstance");
        }
        if (buffHotkeyEventActive) {
            return;
        }
        if (!buffKey) {
            buffKey = makeKey(UE, "F7");
            if (buffKey) {
                log("buff toggle key: F7");
            }
        }
        if (!gameInstance || !buffKey) {
            return;
        }
        const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);
        if (!pc) {
            return;
        }
        if (buffKey) {
            let buffDown = !!pc.IsInputKeyDown(buffKey);
            try {
                buffDown = buffDown || !!pc.WasInputKeyJustPressed(buffKey);
            }
            catch (_) {
                // ignore
            }
            if (buffDown && !buffWasDown) {
                toggleBuffPanels("poll");
            }
            buffWasDown = buffDown;
        }
    }
    catch (_) {
        // 世界尚未就绪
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
    try {
        danceFanProbe.stop();
    }
    catch (_) {
        // ignore
    }
    try {
        buffProbe.stop();
    }
    catch (_) {
        // ignore
    }
    try {
        removeAllBuffPanels();
    }
    catch (_) {
        // ignore
    }
    teardownBuffHotkey();
    try {
        removeDebugInputEntry(debugInputHost);
        removeSystembaseInput();
    }
    catch (_) {
        // ignore
    }
    if (characterHostDiscovery !== null) {
        clearInterval(characterHostDiscovery);
        characterHostDiscovery = null;
    }
    for (const hook of characterHostHooks) {
        try {
            hook.proto[hook.name] = hook.orig;
        }
        catch (_) {
            // ignore
        }
    }
    characterHostHooks = [];
    if (characterHostProto) {
        try {
            characterHostProto.__pbzLaiyuanHostPatched = false;
        }
        catch (_) {
            // ignore
        }
    }
    characterHostProto = null;
    for (const hook of appearanceClassHooks) {
        try {
            if (hook.added) {
                delete hook.proto[hook.name];
            }
            else {
                hook.proto[hook.name] = hook.orig;
            }
        }
        catch (_) {
            // ignore
        }
    }
    appearanceClassHooks = [];
    if (appearanceClassProto) {
        try {
            appearanceClassProto.__pbzLaiyuanAppearancePatched = false;
        }
        catch (_) {
            // ignore
        }
    }
    appearanceClassProto = null;
    for (const hook of systembaseClassHooks) {
        try {
            hook.proto[hook.name] = hook.orig;
        }
        catch (_) {
            // ignore
        }
    }
    systembaseClassHooks = [];
    if (systembaseClassProto) {
        try {
            systembaseClassProto.__pbzLaiyuanClassHooked = false;
        }
        catch (_) {
            // ignore
        }
    }
    systembaseClassProto = null;
    if (embedScheduled !== null) {
        clearTimeout(embedScheduled);
        embedScheduled = null;
    }
    if (appearanceHook) {
        const P = appearanceHook.prototype;
        try {
            if (appearanceHook.origInit) {
                P.BP_InitWidget = appearanceHook.origInit;
            }
            if (appearanceHook.origFirst) {
                P.BP_FirstInitWidget = appearanceHook.origFirst;
            }
            if (appearanceHook.origUpdate) {
                P.updateUnifiedText = appearanceHook.origUpdate;
            }
            if (appearanceHook.origTick) {
                P.Tick = appearanceHook.origTick;
            }
            if (appearanceHook.origDestruct) {
                P.Destruct = appearanceHook.origDestruct;
            }
            P.pbzLaiyuanHooked = false;
        }
        catch (_) {
            // ignore
        }
        appearanceHook = null;
    }
    if (appearanceInstance) {
        try {
            if (appearanceInstance.__pbzLaiyuanOrigPreview) {
                appearanceInstance.OnPreviewKeyDown = appearanceInstance.__pbzLaiyuanOrigPreview;
                appearanceInstance.__pbzLaiyuanOrigPreview = null;
            }
        }
        catch (_) {
            // ignore
        }
        try {
            appearanceInstance.__pbzLaiyuanInstalled = false;
        }
        catch (_) {
            // ignore
        }
        appearanceInstance = null;
    }
    if (appearanceKeyProto && appearanceKeyOrig) {
        try {
            appearanceKeyProto.OnPreviewKeyDown = appearanceKeyOrig;
        }
        catch (_) {
            // ignore
        }
    }
    appearanceKeyProto = null;
    appearanceKeyOrig = null;
    removePanel();
    removeEmbeddedWidget();
    removeDebugOutline();
    embedActive = false;
    removeBarLabels();
    removeCombatResourceLabel();
    gameInstance = null;
    key = null;
    wasDown = false;
    debugKey = null;
    debugWasDown = false;
    debugStyle = false;
    buffKey = null;
    buffWasDown = false;
    buffVisible = true;
    buffHotkey = null;
    buffHotkeyEventActive = false;
    buffHotkeyFailureLogged = false;
    hudFont = null;
    hudFontObject = null;
    barAttachAttempts = 0;
    log("stopped");
}

log("started");
try {
    gameInstance = require("puerts").argv.getByName("GameInstance");
    buffProbe.start(gameInstance, updateBuffPanels);
    danceFanProbe.start(gameInstance);
    debugStyle = !!globalThis.pbzAppearanceDebug;
    ensureBarLabels();
    ensureCombatResourceLabel();
    ensureBuffHotkey();
    hookCharacterHost();
}
catch (error) {
    log("initial bar label attach failed: " + error);
}
every(ensureBarLabels, BAR_ATTACH_MS);
every(refreshBarLabels, BAR_REFRESH_MS);
every(ensureCombatResourceLabel, COMBAT_RESOURCE_ATTACH_MS);
every(refreshCombatResource, COMBAT_RESOURCE_REFRESH_MS);
every(updateBuffPanels, BUFF_REFRESH_MS);
every(ensureBuffHotkey, BUFF_HOTKEY_ATTACH_MS);
every(poll, POLL_MS);
// 数值没有可靠的变更事件，保留低频刷新；只在面板可见时执行。
every(() => {
    if (visible || embedActive) {
        refresh();
    }
}, REFRESH_MS);

exports.stop = stop;
exports.ready = true;
