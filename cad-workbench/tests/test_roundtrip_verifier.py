import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ezdxf

import verify_cad
from vault import sha


class RoundtripVerifier(unittest.TestCase):
    def test_reports_missing_translated_handle_and_geometry_in_backread(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            library = root / "library"
            output = library / "output" / "sample"
            output.mkdir(parents=True)
            source = root / "source.dwg"
            source.write_bytes(b"archived source for integrity check")
            doc = ezdxf.new()
            label = doc.modelspace().add_text("PUMP")
            line = doc.modelspace().add_line((0, 0), (1, 2))
            doc.saveas(library / "source.dxf")
            label.dxf.text = "泵"
            doc.saveas(output / "中文图纸.dxf")
            line.dxf.end = (2, 1)
            doc.saveas(library / "backread.dxf")
            ledger = [{"handle": label.dxf.handle, "chinese": "泵"}, {"handle": "FACE", "chinese": "泵"}]
            (output / "drawing.json").write_text(json.dumps({"translations": ledger}), encoding="utf-8")
            record = dict(id="sample", code="PRP-PR-1", source=source.name, sha256=sha(source),
                          dxf="source.dxf", workingRoundtrip="backread.dxf")
            with patch.object(verify_cad, "BASE", library), patch.dict(os.environ, PID_IMPORT_SOURCE_ROOT=str(root)):
                result = verify_cad.work(record)
            self.assertEqual(result["chineseEntities"], 1)
            self.assertEqual(result["errors"], [
                "中文DWG回读几何差异:" + line.dxf.handle,
                "中文标注句柄缺失:FACE",
            ])
