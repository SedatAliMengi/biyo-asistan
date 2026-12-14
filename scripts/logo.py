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

BOY, GENLIK, PERIYOT = 356.0, 66.0, 236.0      # sarmalın uzunluğu, yarı genişliği, bir tam dönüşün boyu
EGIM = 18                                       # derece
ZEMIN = ("#123A6B", "#0A6B58")                  # koyu zemin: üstündeki parlak renkler öne çıkar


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
    # arkadaki iplik parçaları: aynı renk, daha ince ve soluk
    for isaret, renk in ((1, "url(#ipA)"), (-1, "url(#ipB)")):
        for d in serit(isaret, False):
            p.append(f'<path d="{d}" stroke="{renk}" stroke-width="18" stroke-opacity="0.7"/>')
    # baz çiftleri: bir iplikten ötekine renk geçişli çubuklar, uçlarında parlak boncuk
    n = 13
    for k in range(n):
        y = -BOY / 2 + (k + 0.5) * BOY / n
        ucu = x_of(y, 1)
        if abs(ucu) < 26:                 # ipliklerin kesiştiği yerde çubuk olmaz
            continue
        renk = "url(#bazAB)" if ucu > 0 else "url(#bazBA)"
        p.append(f'<line x1="{-abs(ucu):.2f}" y1="{y:.2f}" x2="{abs(ucu):.2f}" y2="{y:.2f}" stroke="{renk}" stroke-width="9"/>')
    # öndeki iplik parçaları: ışıltı, gövde ve üstünde ince parlaklık çizgisi
    for isaret, renk in ((1, "url(#ipA)"), (-1, "url(#ipB)")):
        for d in serit(isaret, True):
            p.append(f'<path d="{d}" stroke="{renk}" stroke-width="30" stroke-opacity="0.55" filter="url(#isilti)"/>')
            p.append(f'<path d="{d}" stroke="#04182B" stroke-opacity="0.35" stroke-width="31"/>')
            p.append(f'<path d="{d}" stroke="{renk}" stroke-width="25"/>')
            p.append(f'<path d="{d}" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="5" transform="translate(-6 -2)"/>')
    return (f'<g transform="translate(256 256) rotate({EGIM})" fill="none" stroke-linecap="round" stroke-linejoin="round">'
            + "".join(p) + "</g>")


U = BOY / 2
TANIMLAR = f"""<defs>
  <linearGradient id="zemin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{ZEMIN[0]}"/><stop offset="1" stop-color="{ZEMIN[1]}"/></linearGradient>
  <radialGradient id="isik" cx="0.5" cy="0.47" r="0.5"><stop offset="0" stop-color="#3DF5B0" stop-opacity="0.38"/><stop offset="1" stop-color="#3DF5B0" stop-opacity="0"/></radialGradient>
  <linearGradient id="ipA" gradientUnits="userSpaceOnUse" x1="0" y1="{-U}" x2="0" y2="{U}"><stop offset="0" stop-color="#F6FF6B"/><stop offset="0.5" stop-color="#5CF28B"/><stop offset="1" stop-color="#12D6B0"/></linearGradient>
  <linearGradient id="ipB" gradientUnits="userSpaceOnUse" x1="0" y1="{-U}" x2="0" y2="{U}"><stop offset="0" stop-color="#FF8BD0"/><stop offset="0.5" stop-color="#9B8CFF"/><stop offset="1" stop-color="#4CC9FF"/></linearGradient>
  <linearGradient id="bazAB" gradientUnits="userSpaceOnUse" x1="{-GENLIK}" y1="0" x2="{GENLIK}" y2="0"><stop offset="0" stop-color="#B9A6FF"/><stop offset="1" stop-color="#C8FF8A"/></linearGradient>
  <linearGradient id="bazBA" gradientUnits="userSpaceOnUse" x1="{-GENLIK}" y1="0" x2="{GENLIK}" y2="0"><stop offset="0" stop-color="#C8FF8A"/><stop offset="1" stop-color="#B9A6FF"/></linearGradient>
  <filter id="isilti" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="11"/></filter>
</defs>"""


def svg(zemin: str) -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">{TANIMLAR}'
            f'{zemin}<rect width="512" height="512" rx="112" fill="url(#isik)"/>{sarmal()}</svg>')


TAM = svg('<rect width="512" height="512" rx="112" fill="url(#zemin)"/>')        # köşeleri yuvarlak tam simge
KARE = svg('<rect width="512" height="512" fill="url(#zemin)"/>')                # tam kare (maskelenebilir)
# Android uyarlanır simgesinin ön katmanı: saydam zemin; sarmal ortadaki güvenli alana sığacak kadar küçültülür
ON = svg("").replace('translate(256 256)', 'translate(256 256) scale(0.8)')


def ciz(metin: str, boyut: int, hedef: Path) -> None:
    """SVG'yi Edge ile birkaç kat büyük çizer, sonra küçültür (kenarlar pürüzsüz olur)."""
    kat = 4 if boyut <= 256 else 2
    with tempfile.TemporaryDirectory() as gecici:
        sayfa = Path(gecici) / "s.html"
        resim = Path(gecici) / "s.png"
        px = boyut * kat
        govde = metin.replace('width="512" height="512"', f'width="{px}" height="{px}"', 1)
        sayfa.write_text(f'<body style="margin:0;background:transparent">{govde}</body>', encoding="utf-8")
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
        f'    <gradient android:angle="315" android:startColor="{ZEMIN[0]}" android:endColor="{ZEMIN[1]}" />\n</shape>\n',
        encoding="utf-8")
    (res / "mipmap-anydpi-v26").mkdir(exist_ok=True)
    (res / "mipmap-anydpi-v26" / "ic_launcher.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@drawable/ic_launcher_zemin" />\n'
        '    <foreground android:drawable="@mipmap/ic_launcher_on" />\n</adaptive-icon>\n', encoding="utf-8")


if __name__ == "__main__":
    main()
