"""Uygulama logosunu (DNA sarmalı) üretir: web/icon.svg, web/icon-*.png ve Android simgeleri.

Kullanım:  .venv/Scripts/python scripts/logo.py
Gerekenler: Pillow ve Microsoft Edge (SVG'yi yüksek çözünürlükte görüntüye çevirmek için).
"""
from __future__ import annotations

import math
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
EDGE = Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")

BOY, GENLIK, PERIYOT = 350.0, 62.0, 260.0      # sarmalın uzunluğu, yarı genişliği, bir tam dönüşün boyu
EGIM = 14                                       # derece
BAZLAR = [("#7FE3B4", "#FFD166"), ("#FFD166", "#7FE3B4"), ("#8FD0FF", "#FF9E8F"), ("#FF9E8F", "#8FD0FF")]


def x_of(y: float, isaret: int) -> float:
    return isaret * GENLIK * math.sin(2 * math.pi * y / PERIYOT)


def onde(y: float, isaret: int) -> bool:
    return isaret * math.cos(2 * math.pi * y / PERIYOT) > 0


def serit(isaret: int, on: bool) -> list[str]:
    """Bir ipliğin önde (ya da arkada) kalan parçaları: her biri ayrı bir yol."""
    yollar, nokta = [], []
    y = -BOY / 2
    while y <= BOY / 2 + 1e-6:
        if onde(y, isaret) == on:
            nokta.append(f"{x_of(y, isaret):.2f},{y:.2f}")
        elif nokta:
            yollar.append("M" + " L".join(nokta))
            nokta = []
        y += 1.0
    if nokta:
        yollar.append("M" + " L".join(nokta))
    return yollar


def sarmal() -> str:
    p = []
    # arkadaki iplik parçaları: daha ince ve koyu
    for isaret, renk in ((1, "url(#arkaA)"), (-1, "url(#arkaB)")):
        for d in serit(isaret, False):
            p.append(f'<path d="{d}" stroke="{renk}" stroke-width="19"/>')
    # baz çiftleri: iki ipliğin arasında, ortada birleşen iki renkli çubuk
    n, i = 15, 0
    for k in range(n):
        y = -BOY / 2 + (k + 0.5) * BOY / n
        ucu = abs(x_of(y, 1))
        if ucu < 22:                      # ipliklerin kesiştiği yerde çubuk olmaz
            continue
        sol, sag = BAZLAR[i % len(BAZLAR)]
        i += 1
        p.append(f'<line x1="{-ucu:.2f}" y1="{y:.2f}" x2="0" y2="{y:.2f}" stroke="{sol}" stroke-width="10"/>')
        p.append(f'<line x1="0" y1="{y:.2f}" x2="{ucu:.2f}" y2="{y:.2f}" stroke="{sag}" stroke-width="10"/>')
    # öndeki iplik parçaları: kalın, parlak, altında yumuşak gölge
    for isaret, renk in ((1, "url(#onA)"), (-1, "url(#onB)")):
        for d in serit(isaret, True):
            p.append(f'<path d="{d}" stroke="#06301F" stroke-opacity="0.35" stroke-width="31"/>')
            p.append(f'<path d="{d}" stroke="{renk}" stroke-width="25"/>')
    return (f'<g transform="translate(256 256) rotate({EGIM})" fill="none" stroke-linecap="round" stroke-linejoin="round">'
            + "".join(p) + "</g>")


TANIMLAR = """<defs>
  <linearGradient id="zemin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2FB97F"/><stop offset="1" stop-color="#0B4A36"/></linearGradient>
  <radialGradient id="isik" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.20"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
  <linearGradient id="onA" gradientUnits="userSpaceOnUse" x1="-70" y1="0" x2="70" y2="0"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DDF5E8"/></linearGradient>
  <linearGradient id="onB" gradientUnits="userSpaceOnUse" x1="-70" y1="0" x2="70" y2="0"><stop offset="0" stop-color="#FFC857"/><stop offset="1" stop-color="#FFE39A"/></linearGradient>
  <linearGradient id="arkaA" gradientUnits="userSpaceOnUse" x1="-70" y1="0" x2="70" y2="0"><stop offset="0" stop-color="#8FD3B3"/><stop offset="1" stop-color="#6FBF9B"/></linearGradient>
  <linearGradient id="arkaB" gradientUnits="userSpaceOnUse" x1="-70" y1="0" x2="70" y2="0"><stop offset="0" stop-color="#C9952F"/><stop offset="1" stop-color="#B07F22"/></linearGradient>
</defs>"""


def svg(zemin: str) -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">{TANIMLAR}'
            f'{zemin}<circle cx="256" cy="256" r="215" fill="url(#isik)"/>{sarmal()}</svg>')


TAM = svg('<rect width="512" height="512" rx="112" fill="url(#zemin)"/>')        # köşeleri yuvarlak tam simge
KARE = svg('<rect width="512" height="512" fill="url(#zemin)"/>')                # tam kare (maskelenebilir)
# Android uyarlanır simgesinin ön katmanı: saydam zemin; sarmal ortadaki güvenli alana sığacak kadar küçültülür
ON = svg("").replace('<circle cx="256" cy="256" r="215" fill="url(#isik)"/>', "").replace(
    'translate(256 256)', 'translate(256 256) scale(0.82)')


def ciz(metin: str, boyut: int, hedef: Path) -> None:
    """SVG'yi Edge ile 4 kat büyük çizer, sonra küçültür (kenarlar pürüzsüz olur)."""
    kat = 4 if boyut <= 256 else 2
    with tempfile.TemporaryDirectory() as gecici:
        sayfa = Path(gecici) / "s.html"
        resim = Path(gecici) / "s.png"
        px = boyut * kat
        sayfa.write_text(f'<body style="margin:0;background:transparent">{metin.replace("width=\"512\" height=\"512\"", f"width=\"{px}\" height=\"{px}\"", 1)}</body>',
                         encoding="utf-8")
        subprocess.run([str(EDGE), "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                        "--default-background-color=00000000", f"--window-size={px},{px}",
                        f"--screenshot={resim}", sayfa.as_uri()], check=True, capture_output=True, timeout=120)
        hedef.parent.mkdir(parents=True, exist_ok=True)
        Image.open(resim).convert("RGBA").crop((0, 0, px, px)).resize((boyut, boyut), Image.LANCZOS).save(hedef)
    print(f"  {hedef.relative_to(ROOT)}  {boyut}x{boyut}")


def main() -> None:
    web, res = ROOT / "web", ROOT / "android" / "res"
    (web / "icon.svg").write_text(TAM, encoding="utf-8")
    for boyut in (180, 192, 512):
        ciz(KARE if boyut == 180 else TAM, boyut, web / f"icon-{boyut}.png")
    # Android: eski sürümler için hazır simge, Android 8+ için uyarlanır simge (ön katman + zemin)
    for klasor, dp in (("mdpi", 1), ("hdpi", 1.5), ("xhdpi", 2), ("xxhdpi", 3), ("xxxhdpi", 4)):
        ciz(TAM, round(48 * dp), res / f"mipmap-{klasor}" / "ic_launcher.png")
        ciz(ON, round(108 * dp), res / f"mipmap-{klasor}" / "ic_launcher_on.png")
    (res / "drawable").mkdir(exist_ok=True)
    (res / "drawable" / "ic_launcher_zemin.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<shape xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <gradient android:angle="315" android:startColor="#2FB97F" android:endColor="#0B4A36" />\n</shape>\n', encoding="utf-8")
    (res / "mipmap-anydpi-v26").mkdir(exist_ok=True)
    (res / "mipmap-anydpi-v26" / "ic_launcher.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@drawable/ic_launcher_zemin" />\n'
        '    <foreground android:drawable="@mipmap/ic_launcher_on" />\n</adaptive-icon>\n', encoding="utf-8")


if __name__ == "__main__":
    main()
