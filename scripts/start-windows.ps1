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
        $installer = Join-Path $dir.FullName 'install-uv.ps1'
        Invoke-WebRequest -UseBasicParsing 'https://astral.sh/uv/0.13.10/install.ps1' -OutFile $installer
        $env:UV_UNMANAGED_INSTALL = $dir.FullName
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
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
