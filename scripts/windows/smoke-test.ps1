#Requires -Version 5.1
<#
.SYNOPSIS
    Comprobaciones de humo de AIGate en Windows, sin privilegios ni credenciales de IA.

.DESCRIPTION
    Ejecuta, en este orden:
      1. las capacidades declaradas por ``aigate.platform.capabilities()`` y el transporte
         que elige la configuración de la consola;
      2. ``python -m pytest tests/unit -q``;
      3. ``python -m aigate.api --help``;
      4. el arranque de la consola en modo demo (sin helper) y una petición HTTP a loopback.

    El estado de la prueba vive en ``%TEMP%\aigate-smoke``: no toca ``var\`` del checkout ni
    el helper instalado. Cualquier fallo termina con código distinto de cero.

.PARAMETER Port
    Puerto de la consola de prueba.

.PARAMETER PythonCommand
    Intérprete a usar; por defecto el ``.venv`` del checkout si existe.

.PARAMETER SkipTests
    Omite la suite de pruebas unitarias.

.PARAMETER SkipServer
    Omite el arranque de la consola en modo demo.

.EXAMPLE
    pwsh -File scripts\windows\smoke-test.ps1

.NOTES
    No requiere Administrador. Con ``-WhatIf`` solo muestra los pasos.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [int]$Port = 8599,
    [string]$PythonCommand = '',
    [switch]$SkipTests,
    [switch]$SkipServer
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$VenvPython = Join-Path $RepoRoot '.venv\Scripts\python.exe'
if (-not $PythonCommand) {
    $PythonCommand = if (Test-Path $VenvPython) { $VenvPython } else { 'python' }
}
$SmokeRoot = Join-Path $env:TEMP 'aigate-smoke'

function Invoke-Checked {
    param([string]$Exe, [string[]]$Arguments)
    Write-Host "> $Exe $($Arguments -join ' ')"
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "falló: $Exe $($Arguments -join ' ')"
    }
}

function Get-Capabilities {
    # Capacidades y transporte con la configuración de la consola en modo demo.
    $probe = Join-Path $SmokeRoot 'capabilities.py'
    $code = @'
import json
from aigate import platform
from aigate.application import config

caps = config.capabilities(config.ConsoleConfig.from_env())
print(json.dumps(caps, indent=2, sort_keys=True))
required = {
    "capture",
    "enforcement",
    "execution",
    "helper",
    "install",
    "observation",
    "platform",
    "scope",
    "transport",
}
missing = sorted(required - set(caps))
if missing:
    raise SystemExit(f"capacidades incompletas: {missing}")
if caps["platform"] != platform.name():
    raise SystemExit("capabilities() no coincide con platform.name()")
if config.run_dir != platform.run_dir(config.console_dir):
    raise SystemExit("run_dir no procede de aigate.platform")
'@
    Set-Content -Path $probe -Value $code -Encoding UTF8
    Invoke-Checked $PythonCommand @($probe)
}

if (-not $PSCmdlet.ShouldProcess($RepoRoot, 'ejecutar las comprobaciones de humo')) {
    return
}

New-Item -ItemType Directory -Force -Path $SmokeRoot | Out-Null
$env:AIGATE_CONSOLE_DIR = Join-Path $SmokeRoot 'console'
$env:AIGATE_POLICY_STORE = Join-Path $SmokeRoot 'policy'
$env:AIGATE_LAB_RUN_DIR = Join-Path $SmokeRoot 'console\run'
$env:AIGATE_TRANSPORT = 'pipe'
$env:AIGATE_EXECUTION_RECORD = Join-Path $SmokeRoot 'console\execution.json'

Push-Location $RepoRoot
try {
    Write-Host '== 1/4 capacidades de la plataforma =='
    Get-Capabilities

    if ($SkipTests) {
        Write-Host '== 2/4 pruebas unitarias omitidas (-SkipTests) =='
    }
    else {
        Write-Host '== 2/4 pruebas unitarias =='
        Invoke-Checked $PythonCommand @('-m', 'pytest', 'tests/unit', '-q')
    }

    Write-Host '== 3/4 ayuda de la consola =='
    Invoke-Checked $PythonCommand @('-m', 'aigate.api', '--help')

    if ($SkipServer) {
        Write-Host '== 4/4 arranque en modo demo omitido (-SkipServer) =='
    }
    else {
        Write-Host "== 4/4 arranque en modo demo (127.0.0.1:$Port) =="
        $server = Start-Process -FilePath $PythonCommand -PassThru -NoNewWindow `
            -ArgumentList @('-m', 'aigate.api', '--port', "$Port")
        try {
            $deadline = (Get-Date).AddSeconds(60)
            $ready = $false
            while ((Get-Date) -lt $deadline -and -not $ready) {
                Start-Sleep -Milliseconds 500
                try {
                    $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 `
                        -Uri "http://127.0.0.1:$Port/"
                    $ready = $response.StatusCode -eq 200
                }
                catch {
                    $ready = $false
                }
            }
            if (-not $ready) {
                throw "la consola no respondió en 127.0.0.1:$Port en 60 s"
            }
            Write-Host "Consola en modo demo respondiendo en http://127.0.0.1:$Port/"
        }
        finally {
            if (-not $server.HasExited) {
                Stop-Process -Id $server.Id -Force
            }
        }
    }
}
finally {
    Pop-Location
}

Write-Host ''
Write-Host 'Comprobaciones de humo en verde.' -ForegroundColor Green
