#!/usr/bin/env python3
"""Read-only checks for schema_version 1 raster manifests. Requires Python 3.9+ and Pillow."""
import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path


def pair(value, positive=True):
    return (isinstance(value, list) and len(value) == 2
            and all(type(n) in (int, float) and math.isfinite(n)
                    and (n > 0 if positive else 0 <= n <= 1) for n in value))


def local_file(root, value):
    if not isinstance(value, str) or not value or ":" in value or "\\" in value:
        raise ValueError("file must be a relative local path")
    path = Path(value)
    if path.is_absolute():
        raise ValueError("absolute file paths are not supported")
    result = (root / path).resolve()
    if not result.is_relative_to(root):
        raise ValueError("file escapes the manifest directory")
    if not result.is_file():
        raise ValueError(f"missing file: {value}")
    return result


def check(manifest_path, Image):
    root = manifest_path.resolve().parent
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ValueError("expected schema_version 1; use project tooling for other schemas")
    assets = data.get("assets")
    if not isinstance(assets, list) or not assets:
        raise ValueError("assets must be a nonempty list")
    results, errors, warnings, seen = [], [], [], set()
    for index, asset in enumerate(assets):
        label = f"asset[{index}]"
        try:
            if not isinstance(asset, dict):
                raise ValueError("asset must be an object")
            identifier = asset.get("id")
            if not isinstance(identifier, str) or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", identifier):
                raise ValueError("id must use lowercase words separated by hyphens")
            label = identifier
            if identifier in seen:
                raise ValueError("duplicate id")
            seen.add(identifier)
            if asset.get("kind") != "raster":
                raise ValueError("not checked: this checker supports raster assets only")
            expected = asset.get("pixel_size")
            if not pair(expected) or any(type(n) is not int for n in expected):
                raise ValueError("pixel_size must contain two positive integers")
            display = asset.get("display_size")
            if display is not None and not pair(display):
                raise ValueError("display_size must be null or two positive numbers")
            if not pair(asset.get("anchor"), positive=False):
                raise ValueError("anchor must contain two numbers between 0 and 1")
            if not isinstance(asset.get("layer"), str) or not asset["layer"].strip():
                raise ValueError("layer must be a nonempty string")
            states = asset.get("states")
            if not isinstance(states, list) or not states or not all(isinstance(s, str) and s.strip() for s in states):
                raise ValueError("states must be a nonempty list of strings")
            if asset.get("status") not in {"draft", "selected", "delivered", "integrated"}:
                raise ValueError("unknown status")
            alpha = asset.get("alpha")
            if alpha not in {"cutout", "opaque", "any"}:
                raise ValueError("alpha must be cutout, opaque or any")
            source = asset.get("source")
            if not isinstance(source, dict) or not isinstance(source.get("mode"), str) or not source["mode"].strip():
                raise ValueError("source.mode is required")
            generated = source.get("generated_pixel_size")
            if generated is not None and (not pair(generated) or any(type(n) is not int for n in generated)):
                raise ValueError("generated_pixel_size must be null or two positive integers")
            if source.get("prompt_file") is not None:
                local_file(root, source["prompt_file"])
            path = local_file(root, asset.get("file"))
            with Image.open(path) as img:
                if img.format not in {"PNG", "WEBP", "JPEG"} or getattr(img, "n_frames", 1) != 1:
                    raise ValueError("not checked: only static PNG, WebP and JPEG are supported")
                img.load()
                size = list(img.size)
                alpha_range = img.convert("RGBA").getchannel("A").getextrema()
                format_name = img.format
            if size != expected:
                raise ValueError(f"pixel_size mismatch: declared {expected}, actual {size}")
            if alpha == "cutout" and not (alpha_range[0] == 0 and alpha_range[1] > 0):
                raise ValueError(f"cutout needs transparent and visible pixels; alpha range {alpha_range}")
            if alpha == "opaque" and alpha_range != (255, 255):
                raise ValueError(f"opaque asset has alpha range {alpha_range}")
            if alpha_range[1] == 0:
                raise ValueError("asset is entirely invisible")
            if display is None:
                warnings.append(f"{label}: target display size remains unknown")
            elif abs(size[0] / size[1] - display[0] / display[1]) > 0.001:
                warnings.append(f"{label}: aspect ratio differs; verify contain/crop/stretch behavior in context")
            results.append({"id": identifier, "file": asset["file"], "format": format_name,
                            "pixel_size": size, "alpha_range": alpha_range,
                            "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
        except (ValueError, OSError, TypeError, Image.DecompressionBombError) as exc:
            errors.append(f"{label}: {exc}")
    return {"ok": not errors, "checked": len(results), "total": len(assets),
            "assets": results, "warnings": warnings, "errors": errors,
            "scope": "metadata and pixel alpha only; visual quality and runtime behavior require separate review"}


def main():
    if sys.version_info < (3, 9):
        print(json.dumps({"ok": False, "error": "Python 3.9 or newer is required"}))
        return 2
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    try:
        from PIL import Image
    except ImportError:
        print(json.dumps({"ok": False, "error": "Pillow is required; use an approved Python environment with Pillow"}))
        return 2
    try:
        result = check(args.manifest, Image)
    except (OSError, ValueError, TypeError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
