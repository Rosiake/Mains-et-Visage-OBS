# -*- coding: utf-8 -*-
"""
Petit serveur du pack « Mains & Visage », accessible seulement depuis ce PC.

- le site       : http://127.0.0.1:8777/        (source OBS : http://127.0.0.1:8777/?obs)
- ta musique    : les fichiers audio du dossier « Musique » du pack
Rien n'est mis en ligne. Python 3 suffit, aucun module à installer.
"""
import json
import os
import socket
import sys
import urllib.parse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = 8777
ICI = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(ICI, "site")
MUSIQUE = os.path.realpath(os.path.join(ICI, "..", "Musique"))
TYPES = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
         ".flac": "audio/flac", ".aac": "audio/aac", ".opus": "audio/ogg"}
HOTES = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}


def morceaux():
    liste = []
    for racine, dossiers, fichiers in os.walk(MUSIQUE):
        dossiers.sort(key=str.lower)
        for f in sorted(fichiers, key=str.lower):
            nom, ext = os.path.splitext(f)
            if ext.lower() in TYPES:
                chemin = os.path.relpath(os.path.join(racine, f), MUSIQUE).replace("\\", "/")
                liste.append({"nom": nom, "chemin": chemin})
    return liste


def fichier_musique(rel):
    """Chemin réel d'un morceau, seulement à l'intérieur du dossier Musique."""
    p = os.path.realpath(os.path.join(MUSIQUE, rel))
    dedans = p.startswith(MUSIQUE + os.sep)
    return p if dedans and os.path.splitext(p)[1].lower() in TYPES and os.path.isfile(p) else None


class Page(SimpleHTTPRequestHandler):
    extensions_map = {"": "application/octet-stream", ".html": "text/html; charset=utf-8",
                      ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8"}

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def envoyer_json(self, code, obj):
        corps = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def do_GET(self):
        if self.headers.get("Host") not in HOTES:            # un site web ne peut pas se faire passer pour nous
            return self.send_error(403)
        chemin = self.path.split("?")[0]
        if chemin == "/musiques":
            return self.envoyer_json(200, morceaux())
        if chemin.startswith("/musique/"):
            p = fichier_musique(urllib.parse.unquote(chemin[len("/musique/"):]))
            if not p:
                return self.send_error(404)
            with open(p, "rb") as f:
                self.send_response(200)
                self.send_header("Content-Type", TYPES[os.path.splitext(p)[1].lower()])
                self.send_header("Content-Length", str(os.path.getsize(p)))
                self.end_headers()
                try:
                    self.copyfile(f, self.wfile)
                except ConnectionError:
                    pass
            return None
        return super().do_GET()


def main():
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", PORT)) == 0:           # déjà lancé : rien à faire
            print("Le site tourne déjà.")
            return
    if not os.path.isfile(os.path.join(SITE, "index.html")):
        sys.exit("Dossier du site introuvable : " + SITE)
    print(f"Site prêt : http://127.0.0.1:{PORT}/  ({len(morceaux())} morceaux)")
    ThreadingHTTPServer(("127.0.0.1", PORT), partial(Page, directory=SITE)).serve_forever()


if __name__ == "__main__":
    main()
