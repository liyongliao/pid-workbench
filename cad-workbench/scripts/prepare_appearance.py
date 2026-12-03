"""Restore the viewer's generic daylight, finish maps and ocean normals at installation."""
import argparse
import hashlib
import io
import math
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image


DESTINATION = Path(__file__).resolve().parents[1] / "static/appearance"
SKY = "kloofendal_48d_partly_cloudy_puresky_2k.hdr"
SKY_URL = "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/" + SKY
SKY_SHA = "5244534e9cf5b606f2ff513aa00ddb161b0a4826ffd88a0d3bd03ac29247d198"
# SHA-256 of the three ambientCG source JPEGs: colour, roughness and displacement.
SURFACES = {
    "deck": ("DiamondPlate008A", 768, (
        "b50388a76a2ea88e477c603745bab1297f6d931ab0215349b06209de6c50c4af",
        "d4e0ed2d51f50a7b15dabd92e6003ea8ad0a22f1b658b3c399a9a0412328c20d",
        "263fc65f53f28d898a4816d1f404b1f837e62296146caa66543e40d8e805a8fe")),
    "steel": ("Metal032", 768, (
        "49493d6ade78ccbbbd270c6a15e4b4c9b1a097e66ddf28a1073de3e85712d9af",
        "55d3eee2b69008ad3701b18977495531d0e3515105102e56f40a4d1098d10bce",
        "b8ce7b052ca7ae31d5adb7fbd51c6d1b19d69c0ba3ae622be5c2886a172eb821")),
    "enamel": ("PaintedMetal012", 512, (
        "5bbf442ed1e1d9f825ed7794102f37d5a5a6e81c7cefd58c4300770c2b18339a",
        "4474096e77d3cb223cdaf7d7b4b4164ac193818ef74fd79dcceeb4ce3ee190e9",
        "a620411f2cda85f2fbc47ef4d9ab70bc5d32a0e5393c6f681657080d51fb6b88")),
}


def check_digest(data, expected, name):
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"素材校验失败 {name}")
    return data


def download(url, destination):
    request = urllib.request.Request(url, headers={"User-Agent": "pid-workbench-asset-installer"})
    with urllib.request.urlopen(request, timeout=30) as source, destination.open("wb") as target:
        shutil.copyfileobj(source, target)


def make_surface(asset, size, digests, temp):
    archive = temp / (asset + ".zip")
    download(f"https://ambientcg.com/get?file={asset}_1K-JPG.zip", archive)
    maps = []
    with zipfile.ZipFile(archive) as package:
        for kind, digest in zip(("Color", "Roughness", "Displacement"), digests):
            name = f"{asset}_1K-JPG_{kind}.jpg"
            data = check_digest(package.read(name), digest, name)
            with Image.open(io.BytesIO(data)) as image:
                maps.append(np.array(image.convert("RGB")))
    red, green, blue = maps[0].astype(float).transpose(2, 0, 1)
    luminance = np.floor(red * .2126 + green * .7152 + blue * .0722 + .5).astype(np.uint8)
    pixels = np.stack((luminance, maps[1][:, :, 0], maps[2][:, :, 0]), axis=2)
    return Image.fromarray(pixels).resize((size, size), Image.Resampling.LANCZOS)


def ocean_normal():
    width = 512
    y, x = np.mgrid[:width, :width]
    dx, dy = np.zeros_like(x, dtype=float), np.zeros_like(y, dtype=float)
    state = 31971

    def random():
        nonlocal state
        state = (state * 1664525 + 1013904223) % 2**32
        return state / 2**32

    for i in range(48):
        angle, frequency = random() * math.tau, 2 + i * .9
        wx, wy = round(math.cos(angle) * frequency), round(math.sin(angle) * frequency)
        phase, amplitude = random() * math.tau, .10 / (1 + i * .06)
        slope = np.cos((wx * x + wy * y) / width * math.tau + phase) * amplitude / math.hypot(wx, wy)
        dx += wx * slope
        dy += wy * slope
    normal = np.sqrt(dx * dx + dy * dy + 1)
    rgb = np.stack((dx / normal, dy / normal, 1 / normal), axis=2)
    return Image.fromarray(np.rint((rgb * .5 + .5) * 255).astype(np.uint8))


def prepare(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory) as staging:
        temp = Path(staging)
        sky = directory / "coastal-day.hdr"
        if not sky.exists():
            download(SKY_URL, temp / sky.name)
            check_digest((temp / sky.name).read_bytes(), SKY_SHA, SKY)
            (temp / sky.name).replace(sky)
        for name in (*SURFACES, "water"):
            target = directory / (name + ".webp")
            if not target.exists():
                image = ocean_normal() if name == "water" else make_surface(*SURFACES[name], temp)
                image.save(temp / target.name, lossless=True, method=6)
                (temp / target.name).replace(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="准备已校验来源的工作台通用显示素材")
    parser.add_argument("--directory", type=Path, default=DESTINATION)
    try:
        prepare(parser.parse_args().directory)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"显示素材准备未完成。{exc}\n")
