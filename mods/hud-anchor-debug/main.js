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
