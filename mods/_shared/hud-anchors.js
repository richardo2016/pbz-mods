"use strict";
// Shared HUD anchors for Phantom Blade Zero.
//
// Resolves controls that are safe to use as layout references. The health and
// Shachi bars are special: their visible length is driven by material scalars,
// so use resolveBarGeometry() instead of widget desired sizes.

function widgetClassName(widget) {
    try {
        return widget.GetClass().GetName();
    }
    catch (_) {
        return "?";
    }
}

function widgetName(widget) {
    try {
        return widget.GetName();
    }
    catch (_) {
        return widgetClassName(widget);
    }
}

function desiredSize(widget) {
    try {
        const size = widget.GetDesiredSize();
        return { x: Number(size.X), y: Number(size.Y) };
    }
    catch (_) {
        return null;
    }
}

function transformOf(widget) {
    try {
        const tr = widget.RenderTransform;
        return {
            scaleX: Number(tr.Scale.X),
            scaleY: Number(tr.Scale.Y),
            translationX: Number(tr.Translation.X),
            translationY: Number(tr.Translation.Y),
        };
    }
    catch (_) {
        return null;
    }
}

function rootWidget(widget) {
    try {
        return widget.WidgetTree && widget.WidgetTree.RootWidget;
    }
    catch (_) {
        return null;
    }
}

function overlayHost(widget) {
    if (!widget) {
        return null;
    }
    try {
        if (typeof widget.AddChildToOverlay === "function") {
            return widget;
        }
    }
    catch (_) {
        // not an Overlay
    }
    const root = rootWidget(widget);
    if (root && typeof root.AddChildToOverlay === "function") {
        return root;
    }
    try {
        const parent = widget.GetParent();
        if (parent && typeof parent.AddChildToOverlay === "function") {
            return parent;
        }
    }
    catch (_) {
        // no usable parent
    }
    return null;
}

function findSlotOverlay(widget) {
    let current = widget;
    for (let i = 0; i < 7 && current; i++) {
        if (typeof current.AddChildToOverlay === "function") {
            const size = desiredSize(current);
            if (size && size.x >= 40 && size.x <= 200 && size.y >= 40 && size.y <= 200) {
                return current;
            }
        }
        try {
            current = current.GetParent();
        }
        catch (_) {
            return null;
        }
    }
    return null;
}

function describeWidget(widget) {
    if (!widget) {
        return "null";
    }
    const size = desiredSize(widget);
    const transform = transformOf(widget);
    return widgetClassName(widget) + ":" + widgetName(widget)
        + " size=" + (size ? size.x + "x" + size.y : "?")
        + " trans=" + (transform ? transform.translationX + "," + transform.translationY : "?")
        + " scale=" + (transform ? transform.scaleX + "," + transform.scaleY : "?");
}

function addAnchor(anchors, id, label, widget, kind) {
    if (!widget) {
        return;
    }
    anchors.push({
        id,
        label,
        kind: kind || "control",
        widget,
        host: overlayHost(widget),
        size: desiredSize(widget),
        transform: transformOf(widget),
    });
}

function resolveBarGeometry(hud) {
    const rootBar = hud && hud.WB_PlayerHPBar_82;
    const hpBar = rootBar && rootBar.AnimHPBar_1;
    const shachiBar = rootBar && rootBar.AnimBreakmeterBar;
    if (!rootBar || !hpBar || !shachiBar) {
        return null;
    }

    const shachiBarX = Number(shachiBar.BarX);
    const hpBarX = Number(hpBar.BarX);
    let shachiEnd = 0;
    try {
        shachiEnd = Number(rootBar.NS_UI_ShaChiBar_Full_001.RenderTransform.Translation.X);
    }
    catch (_) {
        shachiEnd = 0;
    }
    const fixedOffset = shachiEnd - shachiBarX;
    const hpEnd = isFinite(fixedOffset) && fixedOffset > 0 ? hpBarX + fixedOffset : hpBarX;
    const hpSize = desiredSize(hpBar);
    const shachiSize = desiredSize(shachiBar);

    return {
        rootBar,
        hpBar,
        shachiBar,
        hpBarX,
        shachiBarX,
        hpEnd,
        shachiEnd,
        fixedOffset,
        height: hpSize && hpSize.y > 0 ? hpSize.y : 32,
        shachiHeight: shachiSize && shachiSize.y > 0 ? shachiSize.y : 32,
    };
}

function collectAnchors(hud) {
    const anchors = [];
    if (!hud) {
        return anchors;
    }

    const quick = hud.WB_quickslot;
    if (quick) {
        addAnchor(anchors, "medicine-top", "T medicine", quick.TopOverlay, "medicine");
        // WB_quickslot has no BottomOverlay field. The bottom slot's outer
        // overlay is the parent of BottomAction; the plain `Overlay` is the
        // whole quickslot canvas (512x512), not the R slot.
        const bottomHost = findSlotOverlay(quick.BottomAction)
            || findSlotOverlay(quick.BottomMedicineNum)
            || findSlotOverlay(quick.Icon_next)
            || quick.Overlay;
        addAnchor(anchors, "medicine-bottom", "R medicine", bottomHost, "medicine");
    }

    const weapon = hud.W_WeaponUI;
    if (weapon) {
        addAnchor(anchors, "weapon-main-1", "weapon 1", weapon.MainWeaponOverlay, "weapon");
        addAnchor(anchors, "weapon-main-2", "weapon 2", weapon.MainWeaponOverlay_1, "weapon");
        addAnchor(anchors, "weapon-shachi-1", "shachi 1", weapon.Overlay_ShaChiWeapon_1, "weapon");
        addAnchor(anchors, "weapon-shachi-2", "shachi 2", weapon.Overlay_ShaChiWeapon_2, "weapon");
        addAnchor(anchors, "combat-art-overlay", "combat art overlay",
            weapon.CombatArtActionOverlay, "control");
        addAnchor(anchors, "shadow-resource", "shadow resource", weapon.spirtiShadow, "control");
    }

    return anchors;
}

module.exports = {
    collectAnchors,
    resolveBarGeometry,
    describeWidget,
    overlayHost,
    findSlotOverlay,
    desiredSize,
    transformOf,
};
