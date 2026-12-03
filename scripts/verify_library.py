"""Read-only audit of a mounted PID library. No drawing content is printed."""
import argparse
import contextlib
import hashlib
import json
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'cad-workbench'))
from vault import original


def audit(base):
    base = Path(base).resolve()
    vault_root = None
    database = base / 'workbench.sqlite3'
    if database.is_file():
        vault_root = base
        with contextlib.closing(sqlite3.connect(database.as_uri()+'?mode=ro', uri=True)) as db:
            head = db.execute('SELECT generation FROM head').fetchone()
        if not head or not re.fullmatch(r'[A-Za-z0-9_-]+', head[0]):
            raise ValueError('资料盘缺少有效的已发布修订')
        base = vault_root / 'revisions' / head[0] / 'library'
    elif base.name == 'library' and base.parent.parent.name == 'revisions':
        root = base.parent.parent.parent
        if (root / 'workbench.sqlite3').is_file():
            vault_root = root
    def read(file):
        return json.loads(file.read_text(encoding="utf-8"))
    records = read(base / "data/manifest.json")
    catalog = read(base / "data/catalog.json")
    ids = {r["id"] for r in records}
    if ids != {d["id"] for d in catalog} or len(ids) != len(records):
        raise ValueError("目录与清单的图纸 ID 不一致")
    verified = 0
    for record in records:
        with original(base, record, vault_root=vault_root).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != record["sha256"]:
                raise ValueError("原始 DWG 校验失败：" + record["id"])
        out = base / "output" / record["id"]
        for name in ("drawing.json", "original.svg", "chinese.svg", "中文图纸.dxf", "中文图纸.dwg"):
            if (out / name).stat().st_size == 0: raise ValueError("缺少图纸产物：" + record["id"])
        if not (base / record["dxf"]).is_file(): raise ValueError("缺少源 DXF：" + record["id"])
        verified += 1
    links = [r for d in catalog for r in d["references"] if r.get("targets")]
    if any(target not in ids for r in links for target in r["targets"]):
        raise ValueError("关联指向目录以外的图纸")
    return {"drawings":len(records),"verifiedOriginals":verified,"resolvedReferences":len(links),
            "accessConfigured":((vault_root or base) / "data/access-control.json").is_file()}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("library", type=Path, help="资料盘根目录或具体图纸库目录")
    args = parser.parse_args()
    print(json.dumps(audit(args.library), ensure_ascii=False))
