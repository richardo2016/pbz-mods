"use strict";

const assert = require("node:assert");
const path = require("node:path");
const anchors = require(path.join(__dirname, "..", "mods", "_shared", "hud-anchors.js"));

function widget(extra) {
    return Object.assign({
        GetDesiredSize: () => ({ X: 32, Y: 32 }),
        GetClass: () => ({ GetName: () => "Fake" }),
        GetName: () => "Fake",
    }, extra || {});
}

const hud = {
    WB_PlayerHPBar_82: {
        AnimHPBar_1: widget({ BarX: 797.146 }),
        AnimBreakmeterBar: widget({ BarX: 383.46 }),
        NS_UI_ShaChiBar_Full_001: {
            RenderTransform: { Translation: { X: 395.075, Y: 0 } },
        },
    },
};

const geometry = anchors.resolveBarGeometry(hud);
assert.ok(geometry, "resolves bar geometry");
assert.ok(Math.abs(geometry.fixedOffset - 11.615) < 0.01, "uses fixed end-cap offset");
assert.ok(Math.abs(geometry.hpEnd - 808.761) < 0.02, "adds the fixed offset to HP");
assert.ok(Math.abs(geometry.shachiEnd - 395.075) < 0.01, "uses the Shachi end marker");
assert.strictEqual(geometry.height, 32, "reads widget height");

const quick = {
    TopOverlay: widget({ AddChildToOverlay: () => ({}) }),
    Overlay: widget({ AddChildToOverlay: () => ({}) }),
};
const quickAnchors = anchors.collectAnchors({ WB_quickslot: quick });
assert.ok(quickAnchors.some((a) => a.id === "medicine-top"), "finds top medicine");
assert.ok(quickAnchors.some((a) => a.id === "medicine-bottom"), "finds bottom medicine");

console.log("hud-anchors: tests passed");
