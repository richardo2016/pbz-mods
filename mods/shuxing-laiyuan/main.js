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
const ICON_SIZE = 26;
const ROW_COLOR = [0.93, 0.91, 0.87];
const DIM_COLOR = [0.66, 0.64, 0.60];
const LINE_COLOR = [0.55, 0.50, 0.42, 0.30];
const PANEL_BG = [0.02, 0.02, 0.02, 0.82];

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

function makeKey(UE) {
    try {
        return new UE.Key(TOGGLE_KEY);
    }
    catch (_) {
        // 尝试属性赋值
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

// 1px 内线（无外框表格的分隔线）。
function makeLine(UE, parent) {
    const box = UE.NewObject(UE.SizeBox.StaticClass(), parent);
    box.SetHeightOverride(1);
    const b = UE.NewObject(UE.Border.StaticClass(), box);
    b.SetBrushColor(new UE.LinearColor(LINE_COLOR[0], LINE_COLOR[1], LINE_COLOR[2], LINE_COLOR[3]));
    box.SetContent(b);
    return box;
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

function setRowText(index, content) {
    if (index < 0 || index >= rows.length || !rows[index]) {
        return;
    }
    try {
        const UE = require("ue");
        rows[index].SetText(UE.KismetTextLibrary.Conv_StringToText(content));
    }
    catch (_) {
        // 忽略
    }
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
function addItemBlock(UE, box, textIndex) {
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
    rows[textIndex * 2 + 1] = head;
    rows[textIndex * 2 + 2] = bonus;
}

function createPanel() {
    const UE = require("ue");
    const pc = UE.GameplayStatics.GetPlayerController(gameInstance, 0);

    const sizeBox = UE.NewObject(UE.SizeBox.StaticClass(), gameInstance);
    sizeBox.SetWidthOverride(PANEL_WIDTH);
    const border = UE.NewObject(UE.Border.StaticClass(), sizeBox);
    border.SetBrushColor(new UE.LinearColor(PANEL_BG[0], PANEL_BG[1], PANEL_BG[2], PANEL_BG[3]));
    border.SetPadding(new UE.Margin(16, 12, 16, 12));
    sizeBox.SetContent(border);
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

    const title = makeText(UE, border, "属性来源（F7 隐藏）", 19, ROW_COLOR);
    box.AddChildToVerticalBox(title).SetPadding(new UE.Margin(2, 0, 2, 6));
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 0, 0, 6));

    // 1) 角色实时属性（优先级最高）
    const attrHeader = makeText(UE, border, "当前属性", 13, DIM_COLOR);
    box.AddChildToVerticalBox(attrHeader).SetPadding(new UE.Margin(2, 0, 2, 2));
    rows = [null, null, null, null, null];
    rows[0] = makeText(UE, border, "", 17, ROW_COLOR);
    box.AddChildToVerticalBox(rows[0]).SetPadding(new UE.Margin(2, 0, 2, 6));
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 0, 0, 4));

    // 2) 黑石 / 杀气琥珀（碎片与加成并入各自条目）
    addItemBlock(UE, box, 0);
    box.AddChildToVerticalBox(makeLine(UE, box)).SetPadding(new UE.Margin(0, 4, 0, 4));
    addItemBlock(UE, box, 1);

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
    removePanel();
    removeBarLabels();
    removeCombatResourceLabel();
    gameInstance = null;
    key = null;
    wasDown = false;
    hudFont = null;
    hudFontObject = null;
    barAttachAttempts = 0;
    log("stopped");
}

log("started");
try {
    gameInstance = require("puerts").argv.getByName("GameInstance");
    ensureBarLabels();
    ensureCombatResourceLabel();
}
catch (error) {
    log("initial bar label attach failed: " + error);
}
every(poll, POLL_MS);
every(ensureBarLabels, BAR_ATTACH_MS);
every(refreshBarLabels, BAR_REFRESH_MS);
every(ensureCombatResourceLabel, COMBAT_RESOURCE_ATTACH_MS);
every(refreshCombatResource, COMBAT_RESOURCE_REFRESH_MS);
every(() => {
    if (visible) {
        refresh();
    }
}, REFRESH_MS);

exports.stop = stop;
exports.ready = true;
