#Requires -Version 5.1
<#
.SYNOPSIS
    Prepara el laboratorio de demostración de AIGate y arranca el servidor de fixtures.

.DESCRIPTION
    Crea el almacén de políticas del laboratorio con la revisión de demostración, comprueba
    los fixtures de eventos y el bundle ML, y arranca ``fixtures\fixture_server.py`` en
    loopback. Todo ocurre como usuario ordinario: el laboratorio de Windows no crea
    namespaces ni toca el firewall, así que el tráfico es sintético y las operaciones de red
    siguen deshabilitadas hasta instalar el helper con ``install-helper.ps1``.

.PARAMETER HostIp
    Dirección donde escucha el servidor de fixtures; por defecto loopback.

.PARAMETER AllowedPort
    Puerto que la política de demostración permite.

.PARAMETER BlockedPort
    Puerto que la política de demostración bloquea.

.PARAMETER NoServer
    Prepara los datos pero no arranca el servidor de fixtures.

.PARAMETER StoreDir
    Almacén de políticas; por defecto ``var\policy`` del checkout.

.EXAMPLE
    pwsh -File scripts\windows\lab.ps1 -NoServer

.NOTES
    No requiere Administrador ni credenciales de IA. El equivalente en Linux es
    ``scripts/lab_setup.sh``; con ``-WhatIf`` no crea ni arranca nada.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$HostIp = '127.0.0.1',
    [int]$AllowedPort = 18080,
    [int]$BlockedPort = 18443,
    [string]$StoreDir = '',
    [switch]$NoServer
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$VenvPython = Join-Path $RepoRoot '.venv\Scripts\python.exe'
$Python = if (Test-Path $VenvPython) { $VenvPython } else { 'python' }
if (-not $StoreDir) {
    $StoreDir = Join-Path $RepoRoot 'var\policy'
}
$FixturePolicy = Join-Path $RepoRoot 'fixtures\policy\port-exception.yaml'
$FixtureEvents = Join-Path $RepoRoot 'fixtures\policy\events-port.json'
$FixtureServer = Join-Path $RepoRoot 'fixtures\fixture_server.py'
$ModelDir = Join-Path $RepoRoot 'models\flow-classifier'

function Invoke-Checked {
    param([string]$Exe, [string[]]$Arguments)
    Write-Host "> $Exe $($Arguments -join ' ')"
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "falló: $Exe $($Arguments -join ' ')"
    }
}

foreach ($required in @($FixturePolicy, $FixtureEvents, $FixtureServer)) {
    if (-not (Test-Path $required)) {
        throw "falta el fixture $required"
    }
}

$env:AIGATE_POLICY_STORE = $StoreDir
$env:AIGATE_CONSOLE_DIR = Join-Path $RepoRoot 'var\console'
$env:AIGATE_TRANSPORT = 'pipe'

if ($PSCmdlet.ShouldProcess($StoreDir, 'preparar el almacén de políticas de demostración')) {
    Invoke-Checked $Python @('-m', 'aigate.policy', 'init')
    Invoke-Checked $Python @('-m', 'aigate.policy', 'import', $FixturePolicy)
    Invoke-Checked $Python @('-m', 'aigate.policy', 'save', '-m', 'demostración Windows')
    Invoke-Checked $Python @('-m', 'aigate.policy', 'plan', '--ref', 'head')
}

if (Test-Path (Join-Path $ModelDir 'metadata.json')) {
    Write-Host "Bundle ML: $ModelDir"
}
else {
    Write-Host -ForegroundColor Yellow "Sin bundle ML en $ModelDir."
    Write-Host -ForegroundColor Yellow '       MONITOR y SIMULATE funcionan sin él;'
    Write-Host -ForegroundColor Yellow '       para entrenarlo: python -m aigate.models.train'
}

Write-Host ''
Write-Host 'Laboratorio preparado:'
Write-Host "  almacén:            $StoreDir"
Write-Host "  consola:            $env:AIGATE_CONSOLE_DIR"
Write-Host "  eventos de demo:    $FixtureEvents"
Write-Host "  puerto permitido:   $AllowedPort"
Write-Host "  puerto bloqueado:   $BlockedPort"

if ($NoServer) {
    Write-Host 'Servidor de fixtures omitido (-NoServer).'
    return
}

if ($PSCmdlet.ShouldProcess("${HostIp}:${AllowedPort}", 'arrancar el servidor de fixtures')) {
    Write-Host 'Servidor de fixtures en marcha; Ctrl+C para detenerlo.'
    & $Python $FixtureServer --host $HostIp --port $AllowedPort
    exit $LASTEXITCODE
}
