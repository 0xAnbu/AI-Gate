#Requires -Version 5.1
<#
.SYNOPSIS
    Arranca la consola AIGate en loopback (sin privilegios).

.DESCRIPTION
    Ejecuta ``python -m aigate.api`` —servidor único: API versionada y consola compilada en el
    mismo origen y puerto— con las variables de entorno del servidor: el directorio de la
    consola, el transporte del helper (``pipe`` en Windows) y el registro de identidad de la
    ejecución del agente. Antes de escuchar, el servidor verifica el artefacto (manifiesto y
    hashes) y avisa si las fuentes del frontend son más nuevas que la compilación. Node no
    participa en el arranque: el artefacto se sirve ya compilado.

    La consola solo escucha en loopback; las operaciones de red siguen exigiendo el helper
    privilegiado instalado. Con ``-Demo`` no se consulta el helper: MONITOR, SIMULATE y la
    edición de reglas funcionan sin credenciales de IA ni privilegios.

.PARAMETER Address
    Dirección de escucha; solo se admite loopback.

.PARAMETER Port
    Puerto de la consola (por defecto 8501).

.PARAMETER Transport
    Transporte del helper: ``pipe`` (Windows) o ``sudo``/``userns-lab`` (solo Linux).

.PARAMETER ConsoleDir
    Directorio de estado de la consola; por defecto ``var\console`` del checkout.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\windows\run.ps1 -Port 8600

.NOTES
    No requiere Administrador. En Linux el equivalente es ``make dashboard``.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Address = '127.0.0.1',
    [int]$Port = 8501,
    [ValidateSet('pipe', 'sudo', 'userns-lab')]
    [string]$Transport = 'pipe',
    [string]$ConsoleDir = '',
    [switch]$Demo
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$VenvPython = Join-Path $RepoRoot '.venv\Scripts\python.exe'
$Python = if (Test-Path $VenvPython) { $VenvPython } else { 'python' }

if (-not $ConsoleDir) {
    $ConsoleDir = Join-Path $RepoRoot 'var\console'
}

$env:AIGATE_CONSOLE_DIR = $ConsoleDir
$env:AIGATE_TRANSPORT = $Transport
$env:AIGATE_EXECUTION_RECORD = Join-Path $ConsoleDir 'execution.json'

Write-Host "Consola AIGate en http://${Address}:${Port}"
Write-Host "  directorio de la consola: $ConsoleDir"
Write-Host "  transporte del helper:    $Transport"
if ($Demo) {
    Write-Host '  modo demo: sin helper ni credenciales; las operaciones de red quedan fuera.'
}
Write-Host 'Detén la consola con Ctrl+C.'

if (-not $PSCmdlet.ShouldProcess($Address, 'arrancar la consola')) {
    return
}

Push-Location $RepoRoot
try {
    & $Python -m aigate.api --address $Address --port $Port
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
