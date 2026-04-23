#!/usr/bin/env python3
# Fetches all themes from terminalcolors.com and appends them to termthemes.json

import json
import re
import sys
import time
import urllib.request
from pathlib import Path

THEME_PATHS = [
    "/themes/apprentice/default/",
    "/themes/ayu/dark/",
    "/themes/ayu/light/",
    "/themes/ayu/mirage/",
    "/themes/catppuccin/mocha/",
    "/themes/catppuccin/macchiato/",
    "/themes/catppuccin/frappe/",
    "/themes/catppuccin/latte/",
    "/themes/cobalt2/default/",
    "/themes/deus/default/",
    "/themes/dracula/default/",
    "/themes/dracula/soft/",
    "/themes/everforest/dark/",
    "/themes/everforest/light/",
    "/themes/github/dark/",
    "/themes/github/dark-dimmed/",
    "/themes/github/dark-high-contrast/",
    "/themes/github/dark-colorblind/",
    "/themes/gotham/default/",
    "/themes/gruvbox/dark/",
    "/themes/gruvbox/dark-hard-contrast/",
    "/themes/gruvbox/dark-soft-contrast/",
    "/themes/gruvbox/light/",
    "/themes/iceberg/dark/",
    "/themes/iceberg/light/",
    "/themes/jellybeans/default/",
    "/themes/kanagawa/wave/",
    "/themes/kanagawa/dragon/",
    "/themes/kanagawa/lotus/",
    "/themes/lucario/default/",
    "/themes/miasma/default/",
    "/themes/moonfly/default/",
    "/themes/night-owl/dark/",
    "/themes/night-owl/light/",
    "/themes/nightfly/default/",
    "/themes/nightfox/default/",
    "/themes/nightfox/dayfox/",
    "/themes/nightfox/dawnfox/",
    "/themes/nightfox/duskfox/",
    "/themes/noctis/default/",
    "/themes/noctis/azureus/",
    "/themes/noctis/bordo/",
    "/themes/noctis/minimus/",
    "/themes/nord/default/",
    "/themes/nordic/default/",
    "/themes/one/dark/",
    "/themes/one/light/",
    "/themes/one-half/dark/",
    "/themes/one-half/light/",
    "/themes/panda/default/",
    "/themes/posterpole/default/",
    "/themes/posterpole/gray/",
    "/themes/rose-pine/default/",
    "/themes/rose-pine/moon/",
    "/themes/rose-pine/dawn/",
    "/themes/seoul256/dark/",
    "/themes/seoul256/light/",
    "/themes/shades-of-purple/default/",
    "/themes/shades-of-purple/super-dark/",
    "/themes/solarized/dark/",
    "/themes/solarized/light/",
    "/themes/sonokai/default/",
    "/themes/sonokai/atlantis/",
    "/themes/sonokai/andromeda/",
    "/themes/sonokai/shusia/",
    "/themes/srcery/default/",
    "/themes/tender/default/",
    "/themes/tokyo-night/default/",
    "/themes/tokyo-night/day/",
    "/themes/tokyo-night/storm/",
    "/themes/tokyo-night/moon/",
    "/themes/tomorrow/night/",
    "/themes/tomorrow/default/",
    "/themes/tomorrow/night-eighties/",
    "/themes/tomorrow/night-blue/",
    "/themes/tomorrow/night-bright/",
    "/themes/zenbones/zenwritten-dark/",
    "/themes/zenbones/zenwritten-light/",
    "/themes/zenbones/neobones-dark/",
    "/themes/zenbones/neobones-light/",
]

BASE_URL = "https://terminalcolors.com"


def path_to_slug(theme_path: str) -> str:
    # /themes/catppuccin/mocha/ -> catppuccin-mocha
    parts = theme_path.strip("/").split("/")  # ["themes", "catppuccin", "mocha"]
    name, variant = parts[1], parts[2]
    if variant == "default":
        return name
    return f"{name}-{variant}"


def path_to_display_name(theme_path: str) -> str:
    parts = theme_path.strip("/").split("/")
    name, variant = parts[1], parts[2]

    def titlecase(s: str) -> str:
        # Handle special cases
        specials = {
            "one-half": "One Half",
            "rose-pine": "Rosé Pine",
            "night-owl": "Night Owl",
            "shades-of-purple": "Shades of Purple",
            "tokyo-night": "Tokyo Night",
            "one": "One",
            "ayu": "Ayu",
            "catppuccin": "Catppuccin",
            "cobalt2": "Cobalt2",
            "everforest": "Everforest",
            "gruvbox": "Gruvbox",
            "iceberg": "Iceberg",
            "jellybeans": "Jellybeans",
            "kanagawa": "Kanagawa",
            "lucario": "Lucario",
            "miasma": "Miasma",
            "moonfly": "Moonfly",
            "nightfly": "Nightfly",
            "nightfox": "Nightfox",
            "noctis": "Noctis",
            "nord": "Nord",
            "nordic": "Nordic",
            "posterpole": "Posterpole",
            "seoul256": "Seoul256",
            "solarized": "Solarized",
            "sonokai": "Sonokai",
            "srcery": "Srcery",
            "tender": "Tender",
            "tomorrow": "Tomorrow",
            "zenbones": "Zenbones",
            "gotham": "Gotham",
            "dracula": "Dracula",
            "deus": "Deus",
            "panda": "Panda",
            "apprentice": "Apprentice",
            "github": "GitHub",
        }
        return specials.get(s, " ".join(w.capitalize() for w in s.split("-")))

    variant_names = {
        "default": "",
        "dark": "Dark",
        "light": "Light",
        "mirage": "Mirage",
        "mocha": "Mocha",
        "macchiato": "Macchiato",
        "frappe": "Frappé",
        "latte": "Latte",
        "soft": "Soft",
        "wave": "Wave",
        "dragon": "Dragon",
        "lotus": "Lotus",
        "dayfox": "Dayfox",
        "dawnfox": "Dawnfox",
        "duskfox": "Duskfox",
        "azureus": "Azureus",
        "bordo": "Bordo",
        "minimus": "Minimus",
        "dark-hard-contrast": "Dark Hard Contrast",
        "dark-soft-contrast": "Dark Soft Contrast",
        "dark-dimmed": "Dark Dimmed",
        "dark-high-contrast": "Dark High Contrast",
        "dark-colorblind": "Dark Colorblind",
        "super-dark": "Super Dark",
        "moon": "Moon",
        "dawn": "Dawn",
        "day": "Day",
        "storm": "Storm",
        "night": "Night",
        "night-eighties": "Night Eighties",
        "night-blue": "Night Blue",
        "night-bright": "Night Bright",
        "gray": "Gray",
        "atlantis": "Atlantis",
        "andromeda": "Andromeda",
        "shusia": "Shusia",
        "zenwritten-dark": "Zenwritten Dark",
        "zenwritten-light": "Zenwritten Light",
        "neobones-dark": "Neobones Dark",
        "neobones-light": "Neobones Light",
    }

    base = titlecase(name)
    var = variant_names.get(variant, variant.replace("-", " ").title())
    if var:
        return f"{base} {var}"
    return base


def parse_toml_colors(toml_text: str) -> dict:
    """Minimal TOML parser for the Alacritty color scheme format."""
    result = {}
    current_section = None

    for line in toml_text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        section_match = re.match(r'^\[(.+)\]$', line)
        if section_match:
            current_section = section_match.group(1)
            continue
        kv_match = re.match(r'^(\w+)\s*=\s*"(#[0-9a-fA-F]{3,8})"', line)
        if kv_match and current_section:
            key = kv_match.group(1)
            val = kv_match.group(2)
            result.setdefault(current_section, {})[key] = val

    return result


def toml_to_wave_theme(slug: str, display_name: str, toml_text: str, order: int) -> dict:
    colors = parse_toml_colors(toml_text)

    normal = colors.get("colors.normal", {})
    bright = colors.get("colors.bright", {})
    primary = colors.get("colors.primary", {})
    cursor = colors.get("colors.cursor", {})
    selection = colors.get("colors.selection", {})

    fg = primary.get("foreground", "")
    bg = primary.get("background", "")
    cur = cursor.get("cursor", "")
    sel_bg = selection.get("background", "")

    theme = {
        "display:name": display_name,
        "display:order": order,
        "black": normal.get("black", ""),
        "red": normal.get("red", ""),
        "green": normal.get("green", ""),
        "yellow": normal.get("yellow", ""),
        "blue": normal.get("blue", ""),
        "magenta": normal.get("magenta", ""),
        "cyan": normal.get("cyan", ""),
        "white": normal.get("white", ""),
        "brightBlack": bright.get("black", ""),
        "brightRed": bright.get("red", ""),
        "brightGreen": bright.get("green", ""),
        "brightYellow": bright.get("yellow", ""),
        "brightBlue": bright.get("blue", ""),
        "brightMagenta": bright.get("magenta", ""),
        "brightCyan": bright.get("cyan", ""),
        "brightWhite": bright.get("white", ""),
        "gray": bright.get("black", ""),
        "cmdtext": fg,
        "foreground": fg,
        "selectionBackground": sel_bg,
        "background": bg,
        "cursor": cur,
    }
    return theme


def path_to_download_slug(theme_path: str) -> str:
    # Download URLs always use full {name}-{variant} form, even for "default"
    parts = theme_path.strip("/").split("/")
    return f"{parts[1]}-{parts[2]}"


def fetch_toml(download_slug: str):
    url = f"{BASE_URL}/downloads/alacritty/{download_slug}.toml"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.read().decode("utf-8")
    except Exception as e:
        print(f"  ERROR fetching {url}: {e}", file=sys.stderr)
        return None


def main():
    out_path = Path(__file__).parent.parent / "pkg/wconfig/defaultconfig/termthemes.json"
    with open(out_path) as f:
        existing = json.load(f)

    next_order = max(
        (v.get("display:order", 0) for v in existing.values() if isinstance(v, dict)),
        default=0,
    ) + 1

    added = 0
    skipped = 0

    for theme_path in THEME_PATHS:
        slug = path_to_slug(theme_path)
        display_name = path_to_display_name(theme_path)

        if slug in existing:
            print(f"  SKIP (exists): {slug}")
            skipped += 1
            continue

        download_slug = path_to_download_slug(theme_path)
        print(f"  Fetching: {slug} ({download_slug}) ...", end=" ", flush=True)
        toml_text = fetch_toml(download_slug)
        if toml_text is None:
            continue

        theme = toml_to_wave_theme(slug, display_name, toml_text, next_order)
        existing[slug] = theme
        next_order += 1
        added += 1
        print(f"OK ({display_name})")
        time.sleep(0.15)  # be polite

    with open(out_path, "w") as f:
        json.dump(existing, f, indent=4, ensure_ascii=False)
        f.write("\n")

    print(f"\nDone: {added} added, {skipped} skipped. Total: {len(existing)} themes.")


if __name__ == "__main__":
    main()
