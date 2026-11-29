"use strict";
// Node smoke test for hello-pbz with stand-ins for the game's ue / puerts modules.

const assert = require("node:assert");
const path = require("node:path");
const Module = require("node:module");

function makeUE() {
    class TextBlock {
        SetText() {}
        SetVisibility() {}
        SetColorAndOpacity() {}
        SetShadowColorAndOpacity() {}
        SetShadowOffset() {}
    }
    return {
        TextBlock,
        SlateColor: class {
            constructor() {
                this.SpecifiedColor = null;
            }
        },
        LinearColor: class {
            constructor() {
                this.R = 0;
                this.G = 0;
                this.B = 0;
                this.A = 0;
            }
        },
        Vector2D: class {
            constructor() {
                this.X = 0;
                this.Y = 0;
            }
        },
        Margin: class {
            constructor() {
                this.Left = 0;
                this.Top = 0;
                this.Right = 0;
                this.Bottom = 0;
            }
        },
        GameViewportWidgetSlot: class {
            constructor() {
                this.Offsets = null;
                this.ZOrder = 0;
                this.bAutoRemoveOnWorldRemoved = false;
            }
        },
        ESlateVisibility: { HitTestInvisible: 4 },
        KismetTextLibrary: { Conv_StringToText: (text) => ({ text }) },
        GameViewportSubsystem: { StaticClass: () => ({}) },
        SubsystemBlueprintLibrary: {
            GetEngineSubsystem: () => ({
                AddWidget: () => true,
                RemoveWidget: () => {},
            }),
        },
    };
}

const logs = [];
const originalLoad = Module._load;
const originalLog = console.log;
Module._load = function (request, parent, isMain) {
    if (request === "ue") {
        return makeUE();
    }
    if (request === "puerts") {
        return { argv: { getByName: () => ({}) } };
    }
    return originalLoad.call(this, request, parent, isMain);
};
console.log = (...args) => {
    logs.push(args.join(" "));
};

let mod;
try {
    mod = require(path.join(__dirname, "..", "mods", "hello-pbz", "main.js"));
}
finally {
    Module._load = originalLoad;
    console.log = originalLog;
}

assert.ok(mod && typeof mod.stop === "function", "mod exports stop()");
assert.strictEqual(mod.ready, true, "mod exports ready");
assert.ok(logs.some((line) => line.includes("[HelloPBZ] started")), "mod logs its start");
assert.ok(logs.some((line) => line.includes("[HelloPBZ] toast shown")), "mod shows its toast");
assert.doesNotThrow(() => mod.stop(), "stop() runs");
assert.doesNotThrow(() => mod.stop(), "stop() is idempotent");

console.log("hello-pbz: tests passed");
