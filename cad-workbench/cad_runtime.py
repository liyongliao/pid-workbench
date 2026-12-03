"""Discover native DWG engines and run the same conversion pipeline on each OS."""
from pathlib import Path
import os
import platform
import shutil
import subprocess

BASE = Path(__file__).resolve().parent
ODA_URL = "https://www.opendesign.com/guestfiles/oda_file_converter"
GNU_URL = "https://github.com/LibreDWG/libredwg/releases/tag/0.15"


def native_compatible(path, system, arch):
    try:
        with path.open("rb") as stream:
            header = stream.read(64)
            if header[:2] == b"MZ" and system == "Windows":
                stream.seek(int.from_bytes(header[60:64], "little"))
                pe = stream.read(6)
                return pe[:4] == b"PE\0\0" and int.from_bytes(pe[4:], "little") in (
                    {0x8664, 0xaa64} if arch == "arm64" else {0x8664})
            if header.startswith(b"\x7fELF"):
                return system == "Linux" and int.from_bytes(header[18:20], "little") == {"arm64":183, "x86_64":62}.get(arch)
            if header[:4] == b"\xcf\xfa\xed\xfe":
                return system == "Darwin" and int.from_bytes(header[4:8], "little") == {"arm64":0x100000c,"x86_64":0x1000007}.get(arch)
            return system != "Windows" and (header.startswith(b"#!") or system == "Darwin" and header[:4] == b"\xca\xfe\xba\xbe")
    except OSError:
        return False


def converter_status():
    system = platform.system()
    machine = platform.machine().lower()
    arch = {"amd64":"x86_64", "aarch64":"arm64"}.get(machine, machine)
    folder = BASE / "tools/converters" / f"{system.lower()}-{arch}"
    suffix = ".exe" if system == "Windows" else ""
    override = os.getenv("PID_DWG_CONVERTER")
    wrapper = Path("/usr/local/bin/pid-oda-headless")
    candidates = [folder / ("ODAFileConverter" + suffix), folder / "ODAFileConverter.AppImage",
                  folder / "ODAFileConverter.app/Contents/MacOS/ODAFileConverter"]
    if system == "Darwin":
        candidates.append(BASE / "tools/ODAFileConverter.app/Contents/MacOS/ODAFileConverter")
    if system == "Windows" and os.getenv("ProgramFiles"):
        candidates.extend(sorted((Path(os.environ["ProgramFiles"])/"ODA").glob("ODAFileConverter*/ODAFileConverter.exe"), reverse=True))
    if system == "Linux" and Path("/engine/ODAFileConverter").is_file():
        candidates.insert(0, wrapper)
    found = shutil.which("ODAFileConverter")
    if found:
        candidates.append(Path(found))
    if override:
        candidates = [Path(override).expanduser()]

    def usable(path):
        return path.is_file() and os.access(path, os.X_OK) and native_compatible(path, system, arch)

    enabled = not os.getenv("PID_DISABLE_DWG_CONVERTER")
    path = next((p.resolve() for p in candidates if enabled and usable(p)), None)
    driver = "oda"
    if path in (wrapper, Path("/opt/workbench/oda-headless")) and not usable(Path("/engine/ODAFileConverter")):
        path = None
    if enabled and not override and not path:
        for directory in [folder, Path(shutil.which("dwg2dxf")).parent if shutil.which("dwg2dxf") else folder]:
            if all(usable(directory / (cmd + suffix)) for cmd in ("dwg2dxf", "dxf2dwg")):
                path = (directory / ("dwg2dxf" + suffix)).resolve()
                driver = "libredwg"
                break
    prefer_gnu = system == "Linux" and arch == "arm64"
    info = "GNU LibreDWG 0.15" if prefer_gnu else "ODA File Converter"
    guidance = ("从源码为本机编译，将 dwg2dxf 和 dxf2dwg 放入下列目录或 PATH。" if prefer_gnu else
                "安装与服务器平台匹配的版本，将完整运行目录（含依赖和插件）放入下列目录，或设置 PID_DWG_CONVERTER 指向可执行文件。")
    if system == "Linux" and not prefer_gnu:
        guidance += " 无桌面的 Linux 使用 ODA 时需安装 xvfb 和 xauth。"
    reason = "DWG 转换启动器缺失" if override and Path(override) == wrapper and not wrapper.is_file() else "未配置可用的 DWG 引擎"
    return dict(available=bool(path), bundled=bool(path and path.is_relative_to(BASE/"tools")),
                platform=system, architecture=arch, path=str(path) if path else None, driver=driver,
                name=("GNU LibreDWG" if driver=="libredwg" else "ODA File Converter") if path else reason,
                installDirectory=str(folder), downloadName=info, downloadUrl=GNU_URL if prefer_gnu else ODA_URL,
                guidance=guidance, message="生成 DWG 需要本平台的转换器。")


def convert(src, dst, kind, pattern):
    status = converter_status()
    if not status["available"]:
        raise ValueError(status["message"])
    src, dst = Path(src).resolve(), Path(dst).resolve()
    dst.mkdir(parents=True, exist_ok=True)
    engine = Path(status["path"])
    try:
        if status["driver"] == "libredwg":
            tool = engine if kind == "DXF" else engine.with_name("dxf2dwg" + engine.suffix)
            # An uploaded name may contain literal brackets and other glob characters.
            files = [src/pattern] if (src/pattern).is_file() else sorted(src.glob(pattern))
            if not files:
                raise ValueError("没有匹配的待转换图纸")
            for file in files:
                target = dst / (file.stem + "." + kind.lower())
                subprocess.run([str(tool), "-y", "--as", "r2018", "-o", str(target), str(file)], check=True, timeout=300)
                if kind=="DXF":
                    from cad_legacy_text import repair_conversion
                    repair_conversion(file,target,tool)
        else:
            cmd = [str(engine), str(src), str(dst), "ACAD2018", kind, "0", "0", pattern]
            if platform.system() == "Linux" and not os.getenv("DISPLAY") and engine.name not in ("pid-oda-headless", "oda-headless"):
                cmd = ["xvfb-run", "-a", *cmd]
            subprocess.run(cmd, check=True, timeout=300, cwd=engine.parent)
    except (subprocess.SubprocessError, OSError) as exc:
        raise RuntimeError("DWG 引擎执行失败，请检查运行包、架构及依赖后重试。") from exc


def drawing_font():
    supplied = os.environ.get("PID_CAD_FONT")
    windows_fonts = Path(os.getenv("WINDIR", "C:/Windows")) / "Fonts"
    candidates = [Path(supplied)] if supplied else [
        Path("/System/Library/Fonts/Supplemental/Arial Unicode.ttf"), BASE/"tools/fonts/NotoSansCJKsc-Regular.otf",
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"), windows_fonts/"msyh.ttc", windows_fonts/"simsun.ttc"]
    font = next((p for p in candidates if p.is_file()), None)
    if font is None:
        raise ValueError("未找到中文字体，请安装 Noto CJK 或设置 PID_CAD_FONT")
    return str(font)


def probe():
    """Round trip a known line through the configured engine; no project input."""
    import tempfile
    import ezdxf
    with tempfile.TemporaryDirectory(prefix="cad-probe-") as temp:
        folder=Path(temp)
        doc=ezdxf.new("R2018")
        line=doc.modelspace().add_line((2,3),(5,7))
        doc.saveas(folder/"probe.dxf")
        convert(folder,folder/"dwg","DWG","probe.dxf")
        convert(folder/"dwg",folder/"back","DXF","probe.dwg")
        actual=ezdxf.readfile(folder/"back/probe.dxf").entitydb.get(line.dxf.handle)
        if actual is None or actual.dxftype()!="LINE" or tuple(actual.dxf.end)!=(5,7,0):
            raise ValueError("测试图元回读不一致")
    return "DWG 生成及回读通过"
