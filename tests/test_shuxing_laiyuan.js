"use strict";
// 属性来源 mod 的 Node 冒烟测试：用替身模拟游戏的 ue / puerts 模块。

const assert = require("node:assert");
const path = require("node:path");
const Module = require("node:module");

function makeUE() {
    class Dummy {
        SetText() {}
        SetFont() {}
        SetColorAndOpacity() {}
        SetBrushColor() {}
        SetPadding() {}
        SetContent() {}
        SetVisibility() {}
        SetWidthOverride() {}
        SetHeightOverride() {}
        AddChildToVerticalBox() {
            return { SetPadding() {} };
        }
        AddChildToHorizontalBox() {
            return { SetPadding() {} };
        }
    }
    return {
        NewObject: () => new Dummy(),
        Border: { StaticClass: () => ({}) },
        VerticalBox: { StaticClass: () => ({}) },
        HorizontalBox: { StaticClass: () => ({}) },
        SizeBox: { StaticClass: () => ({}) },
        Overlay: { StaticClass: () => ({}) },
        Button: { StaticClass: () => ({}) },
        Image: { StaticClass: () => ({}) },
        TextBlock: { StaticClass: () => ({}) },
        SlateColor: class { constructor() { this.SpecifiedColor = null; } },
        LinearColor: class { constructor() { this.R = 0; this.G = 0; this.B = 0; this.A = 0; } },
        Margin: class { constructor() { this.Left = 0; this.Top = 0; this.Right = 0; this.Bottom = 0; } },
        SlateFontInfo: class { constructor() { this.Size = 0; } },
        GameViewportWidgetSlot: class { constructor() { this.Offsets = null; this.ZOrder = 0; } },
        ESlateVisibility: { Visible: 0, Collapsed: 1 },
        ESlateColorStylingMode: { UseColor_Specified: 1 },
        KismetTextLibrary: { Conv_StringToText: (text) => ({ text }) },
        GameViewportSubsystem: { StaticClass: () => ({}) },
        SubsystemBlueprintLibrary: {
            GetEngineSubsystem: () => ({ AddWidget: () => true, RemoveWidget: () => {} }),
            GetWorldSubsystem: () => ({ GetUsePropAmount: () => 3 }),
        },
        GameplayStatics: {
            GetPlayerController: () => ({ IsInputKeyDown: () => false }),
            GetPlayerCharacter: () => ({}),
        },
        Key: class { constructor(name) { this.KeyName = name; } },
        BasicAttributeSet: { StaticClass: () => ({}) },
        PBZBlueprintFunctionLibrary: {
            MakeAttribute: () => ({}),
            GetAttributeFromCharacter: () => 0,
        },
        PBZBackPackSubsystem: {
            GetPropData: () => ({ ItemIcon: null }),
        },
        PBZHUDLayout: { GetHUDLayout: () => null },
        Object: { Load: () => null },
    };
}

const originalLoad = Module._load;
const originalWarn = console.warn;
const logs = [];
Module._load = function (request, parent, isMain) {
    if (request === "ue") {
        return makeUE();
    }
    if (request === "puerts") {
        return { argv: { getByName: () => ({}) } };
    }
    return originalLoad.call(this, request, parent, isMain);
};
console.warn = (...args) => {
    logs.push(args.join(" "));
};

let mod;
try {
    mod = require(path.join(__dirname, "..", "mods", "shuxing-laiyuan", "main.js"));
}
finally {
    Module._load = originalLoad;
    console.warn = originalWarn;
}

assert.ok(mod && typeof mod.stop === "function", "mod exports stop()");
assert.strictEqual(mod.ready, true, "mod exports ready");
assert.ok(logs.some((line) => line.includes("[属性来源] started")), "mod logs its start");
assert.doesNotThrow(() => mod.stop(), "stop() runs");
assert.doesNotThrow(() => mod.stop(), "stop() is idempotent");

console.log("shuxing-laiyuan: tests passed");
