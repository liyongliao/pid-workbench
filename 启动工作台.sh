#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PYTHONUTF8=1
for runtime in python3.13 python3.12 python3; do
    if "$runtime" -c 'import sys, venv, ensurepip; assert (3,12) <= sys.version_info[:2] <= (3,13)' 2>/dev/null; then
        exec "$runtime" cad-workbench/bootstrap.py
    fi
done
runtime_dir="$PWD/cad-workbench/.runtime"
mkdir -p "$runtime_dir"
uv_bin="$runtime_dir/uv"
if command -v uv >/dev/null 2>&1; then
    uv_bin=uv
elif [ ! -x "$uv_bin" ]; then
    installer="$runtime_dir/install-uv.sh"
    url=https://astral.sh/uv/0.13.10/install.sh
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --retry 3 "$url" -o "$installer"
    else
        wget -O "$installer" "$url"
    fi
    UV_UNMANAGED_INSTALL="$runtime_dir" sh "$installer"
fi
export UV_PYTHON_INSTALL_DIR="$runtime_dir/python"
"$uv_bin" python install 3.13
exec "$("$uv_bin" python find --managed-python 3.13)" cad-workbench/bootstrap.py
