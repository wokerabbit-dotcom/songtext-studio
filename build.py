#!/usr/bin/env python3
"""Baut die App: setzt src/shell.html, src/app.css, src/core.js und src/app.js zu
einer einzigen index.html zusammen und versioniert den Service Worker.

    python3 build.py

Nur Standardbibliothek. Die fertige index.html läuft gehostet (GitHub Pages) und
als lokale Datei (Doppelklick).
"""
import hashlib
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"


def main():
    shell = (SRC / "shell.html").read_text(encoding="utf-8")
    parts = {
        "/*@@CSS@@*/": (SRC / "app.css").read_text(encoding="utf-8"),
        "/*@@CORE@@*/": (SRC / "core.js").read_text(encoding="utf-8"),
        "/*@@APP@@*/": (SRC / "app.js").read_text(encoding="utf-8"),
    }
    for marker, content in parts.items():
        if marker not in shell:
            raise SystemExit(f"Platzhalter {marker} fehlt in shell.html")
        if "</script" in content.lower() and marker != "/*@@CSS@@*/":
            raise SystemExit(f"{marker}: enthält '</script' – würde die Seite zerbrechen")
        shell = shell.replace(marker, content)
    out = ROOT / "index.html"
    out.write_text(shell, encoding="utf-8")

    digest = hashlib.sha1(shell.encode("utf-8")).hexdigest()[:10]
    sw = (SRC / "sw.js").read_text(encoding="utf-8").replace("@@HASH@@", digest)
    (ROOT / "sw.js").write_text(sw, encoding="utf-8")
    print(f"index.html: {len(shell) // 1024} KB · Service-Worker-Cache {digest}")


if __name__ == "__main__":
    main()
