$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$env:PYTHONUTF8 = '1'
$check = 'import sys, sysconfig, venv, ensurepip; assert sysconfig.get_platform() == ''win-amd64''; assert (3,12) <= sys.version_info[:2] <= (3,13); print(sys.executable)'
$python = $null
foreach ($candidate in @('py -3.13', 'py -3.12', 'python', 'python3')) {
    $name, $version = $candidate.Split(' ')
    if (Get-Command $name -ErrorAction SilentlyContinue) {
        $arguments = @($version | Where-Object { $_ }) + @('-c', $check)
        try { $result = & $name @arguments 2>$null } catch { continue }
        if ($LASTEXITCODE -eq 0 -and $result) {
            $python = $result
            break
        }
    }
}
if (!$python) {
    $dir = New-Item -ItemType Directory -Force 'cad-workbench/.runtime'
    $uv = Join-Path $dir.FullName 'uv.exe'
    if (Get-Command uv -ErrorAction SilentlyContinue) {
        $uv = 'uv'
    } elseif (!(Test-Path $uv)) {
        $stage = New-Item -ItemType Directory (Join-Path $dir.FullName ([guid]::NewGuid().ToString()))
        try {
            $zip = Join-Path $stage.FullName 'uv.zip'
            $url = 'https://github.com/astral-sh/uv/releases/download/0.13.10/uv-x86_64-pc-windows-msvc.zip'
            Invoke-WebRequest -UseBasicParsing $url -OutFile $zip
            if ((Get-FileHash -Algorithm SHA256 $zip).Hash -ne '297b3881fe1adfb922becc2c1613202abb41dc83ea5ff43d472aa087ca1f8683') {
                throw 'uv download checksum mismatch'
            }
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage.FullName)
            Move-Item (Join-Path $stage.FullName 'uv.exe') $uv
        } finally {
            Remove-Item -Recurse -Force $stage.FullName
        }
    }
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $dir.FullName 'python'
    $runtime = 'cpython-3.13-windows-x86_64-none'
    & $uv python install $runtime
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $python = & $uv python find --managed-python $runtime
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
& $python 'cad-workbench/bootstrap.py'
exit $LASTEXITCODE
