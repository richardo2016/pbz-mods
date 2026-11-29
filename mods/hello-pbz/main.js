"use strict";
// hello-pbz - minimal PBZModLoader mod.
// Runs when the loader imports it. Exports stop() for Alt+F5 hot reload.

const TAG = "[HelloPBZ]";
const TOAST_MS = 4000;

const timers = new Set();
let widget = null;
let viewport = null;

function log(message) {
    try {
        console.log(TAG + " " + message);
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

function clearTimers() {
    for (const id of timers) {
        clearTimeout(id);
    }
    timers.clear();
}

function removeToast() {
    try {
        if (widget && viewport) {
            viewport.RemoveWidget(widget);
        }
    }
    catch (error) {
        log("toast cleanup failed: " + error);
    }
    widget = null;
}

function showToast(message) {
    try {
        const UE = require("ue");
        const puerts = require("puerts");
        const gameInstance = puerts.argv.getByName("GameInstance");
        viewport = UE.SubsystemBlueprintLibrary.GetEngineSubsystem(UE.GameViewportSubsystem.StaticClass());
        if (!viewport || !gameInstance) {
            throw new Error("viewport unavailable");
        }
        widget = new UE.TextBlock(gameInstance);
        widget.SetText(UE.KismetTextLibrary.Conv_StringToText(TAG + " " + message));
        widget.SetVisibility(UE.ESlateVisibility.HitTestInvisible);
        const color = new UE.SlateColor();
        const tint = new UE.LinearColor();
        tint.R = 0.4;
        tint.G = 1.0;
        tint.B = 0.5;
        tint.A = 1;
        color.SpecifiedColor = tint;
        widget.SetColorAndOpacity(color);
        const shadow = new UE.LinearColor();
        shadow.A = 1;
        widget.SetShadowColorAndOpacity(shadow);
        const shadowOffset = new UE.Vector2D();
        shadowOffset.X = 1;
        shadowOffset.Y = 1;
        widget.SetShadowOffset(shadowOffset);
        const slot = new UE.GameViewportWidgetSlot();
        const margin = new UE.Margin();
        margin.Left = 24;
        // Below the loader's own Alt+F5 notice (which uses Top=24).
        margin.Top = 96;
        margin.Right = 900;
        margin.Bottom = 122;
        slot.Offsets = margin;
        slot.ZOrder = 1000000;
        slot.bAutoRemoveOnWorldRemoved = true;
        if (!viewport.AddWidget(widget, slot)) {
            throw new Error("AddWidget failed");
        }
        later(removeToast, TOAST_MS);
        log("toast shown");
    }
    catch (error) {
        log("toast unavailable: " + error);
    }
}

function stop() {
    clearTimers();
    removeToast();
    viewport = null;
    log("stopped");
}

log("started");
showToast("Hello from hello-pbz");

exports.stop = stop;
exports.ready = true;
