#Requires -Version 5.1
<#
.SYNOPSIS
    Prepara la consola AIGate en Windows: entorno virtual, dependencias y directorios.

.DESCRIPTION
    Comprueba que el intérprete es Python 3.14, crea ``.venv`` en la raíz del checkout,
    instala ``requirements.txt`` y el paquete en modo editable, y crea los directorios de
    datos del laboratorio. No usa privilegios y no toca el firewall ni el helper: la
    instalación privilegiada es ``install-helper.ps1`` (requiere Administrador).

.PARAMETER PythonCommand
    Intérprete con el que se crea el entorno virtual; por defecto ``python``.

.PARAMETER Dev
    Instala además ``requirements-dev.txt`` (ruff y pytest).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\windows\install.ps1 -Dev

.NOTES
    Solo Windows. El equivalente en Linux es ``make install-dev``. Con ``-WhatIf`` se
    muestra lo que se haría sin crear ni modificar nada.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$PythonCommand = 'python',
    [switch]$Dev
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$VenvRoot = Join-Path $RepoRoot '.venv'
$VenvPython = Join-Path $VenvRoot 'Scripts\python.exe'
$RequiredVersion = '3.14'
$DataDirs = @(
    'var\console',
    'var\console\run',
    'var\policy',
    'data\processed',
    'data\manifests\v2',
    'models\flow-classifier',
    'fixtures\policy'
)

function Invoke-Checked {
    param([string]$Exe, [string[]]$Arguments)
    Write-Host "> $Exe $($Arguments -join ' ')"
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "falló: $Exe $($Arguments -join ' ')"
    }
}

$found = (& $PythonCommand -c "import sys; print('%d.%d' % sys.version_info[:2])").Trim()
if ($LASTEXITCODE -ne 0) {
    throw "no se pudo ejecutar '$PythonCommand': instala Python $RequiredVersion y añádelo al PATH"
}
if ($found -ne $RequiredVersion) {
    throw "se requiere Python $RequiredVersion; '$PythonCommand' es $found"
}
Write-Host "Python $found en '$PythonCommand'"

if (-not (Test-Path $VenvPython)) {
    if ($PSCmdlet.ShouldProcess($VenvRoot, 'crear entorno virtual')) {
        Invoke-Checked $PythonCommand @('-m', 'venv', $VenvRoot)
    }
}

if ($PSCmdlet.ShouldProcess($VenvPython, 'instalar dependencias del paquete')) {
    Invoke-Checked $VenvPython @(
        '-m', 'pip', 'install', '--upgrade', 'pip'
    )
    Invoke-Checked $VenvPython @(
        '-m', 'pip', 'install', '-r', (Join-Path $RepoRoot 'requirements.txt')
    )
    if ($Dev) {
        Invoke-Checked $VenvPython @(
            '-m', 'pip', 'install', '-r', (Join-Path $RepoRoot 'requirements-dev.txt')
        )
    }
    Invoke-Checked $VenvPython @('-m', 'pip', 'install', '-e', $RepoRoot)
}

foreach ($relative in $DataDirs) {
    $target = Join-Path $RepoRoot $relative
    if ($PSCmdlet.ShouldProcess($target, 'crear directorio de datos')) {
        New-Item -ItemType Directory -Force -Path $target | Out-Null
    }
}

Write-Host ''
Write-Host 'Instalación sin privilegios terminada.' -ForegroundColor Green
Write-Host 'Requieren Administrador (no se ejecutan aquí):'
Write-Host '  * instalar los módulos privilegiados y la cuenta dedicada: install-helper.ps1'
Write-Host '  * registrar el helper al arranque y comprobar las ACL: install-helper.ps1'
Write-Host '  * abrir o filtrar tráfico de red (WFP y firewall de Windows)'
Write-Host ''
Write-Host "Siguiente paso: powershell -ExecutionPolicy Bypass -File scripts\windows\run.ps1"
if (-not (Test-Path (Join-Path $RepoRoot 'models\flow-classifier\metadata.json'))) {
    Write-Host -ForegroundColor Yellow 'Aviso: no hay bundle ML en models\flow-classifier.'
    Write-Host -ForegroundColor Yellow '       MONITOR y SIMULATE funcionan sin él.'
}
