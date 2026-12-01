# PBZ Mods

Mods for Phantom Blade Zero, built for [PBZModLoader](https://github.com/KintaroModding/phantombladezero_pbzmodloader) 2.1.0 or later.

## Requirements

- Phantom Blade Zero (Steam build `CL-304629_JKS-17496` tested)
- PBZModLoader 2.1.0 (KintaroModding fork)

The loader takes a JavaScript mod folder and hot-reloads it with `Alt+F5`.
Every mod must export `stop()` and clean up its timers and events there.

## Mods

| Mod | Folder | What it does |
| --- | --- | --- |
| 属性来源 (Attribute Sources) | `mods/shuxing-laiyuan` | Shows black stone / amber counts, live character stats and active buffs as two HUD panels (增幅/减伤 and 基础). It also keeps `current/max` on the player health/Shachi bars, shows pure-Shachi `current/max` under the combat-art slot, and adds a 武器 section for the Dance Fan damage bonus. Toggle the panels with `F7`. |
| HUD 锚点边框 (HUD Anchor Borders) | `mods/hud-anchor-debug` | Debug helper: outlines the player bars and quick-slot controls. Hidden by default; toggle with `F8`. Uses the shared `mods/_shared/hud-anchors.js` resolver. |

## Install a mod

Copy the mod folder into the game:

```
<game folder>\ProjectPBZ\PBZModLoader\mods\<mod id>\
```

The folder name is the mod id. Start the game, then check
`ProjectPBZ\PBZModLoader\loader.log` for the mod's start line. Press `Alt+F5`
in game to reload after changing files.

## Development

```powershell
.\build.ps1            # node --check + tests, no game needed
.\build.ps1 -Deploy    # same, then copy the mod into the game
```

`deploy.ps1` reads the game folder from `-GameDir`, `-ModsDir`, or the
`PBZ_GAME_DIR` environment variable:

```powershell
$env:PBZ_GAME_DIR = "<game folder>"
.\deploy.ps1
```

A mod is a folder with `main.js` and `mod.json`. It runs when the loader
imports it and exports `stop()` for hot reload. `main.js` uses the game's
`ue` and `puerts` modules; `tests/test_mod.js` runs it with Node stand-ins.

## HUD layout convention

Measured in game: the HUD content area is a centred **3200x1440 (20:9)**
region (`UIScaleRule=ShortestSide`), and the game's own HUD elements sit about
60 px inside it. `mods/shuxing-laiyuan` uses that convention so its panel lines up
with the potion slot on any screen wider than 20:9, and with the normal screen
edge on 16:9.

The player health and Shachi bars are material-driven, not layout-driven. Their
widgets can report a tiny default `GetDesiredSize()` while the visible bar is
much longer. `mods/shuxing-laiyuan` therefore anchors its `current/max`
`TextBlock` with a fixed `HorizontalBox` spacer derived from `BarX` plus the
Shachi end-glow offset. Do not derive the bar end by scaling `BarX`
proportionally.

Shared quick-slot anchors live in `mods/_shared/hud-anchors.js`. The top
medicine slot is `WB_quickslot.TopOverlay`; the bottom slot is the nearest
40-200 px Overlay ancestor of `BottomAction`/`BottomMedicineNum`, because
`WB_quickslot` has no `BottomOverlay` field. The four right slots are
`MainWeaponOverlay`, `MainWeaponOverlay_1`, `Overlay_ShaChiWeapon_1` and
`Overlay_ShaChiWeapon_2`. Layout bounds are square while the diamond artwork
overflows them, so rectangular debug borders are expected to look larger than
the diamond.

## Live buff panels

`mods/shuxing-laiyuan` reads active gameplay effects every 500 ms and renders
two HUD panels:

- **增幅/减伤** on the left, including percentage-based modifiers.
- **基础** on the right for flat character attributes.
- **武器** inside the left panel when the Dance Fan accessory (`AC_AnimMovement`)
  is equipped. The value comes from the active `GA_Accessory_AnimMovement_*`
  ability: `min(Total Distance * Distance Damage Multiplier, Max Amplification)`.

All reads are passive. The mod does not write gameplay values or save data.

## License

MIT. Phantom Blade Zero and its assets belong to their owners.
