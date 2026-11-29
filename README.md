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
| 属性来源 (Attribute Sources) | `mods/shuxing-laiyuan` | Shows black stone / amber counts, their permanent bonuses and live character stats. It also keeps `current/max` on the right end of the player health and Shachi bars. Toggle the panel with `F7`. |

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

## License

MIT. Phantom Blade Zero and its assets belong to their owners.
