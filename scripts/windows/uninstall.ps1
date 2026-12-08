#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Retira todo lo que instala AIGate en Windows (requiere Administrador y confirmación).

.DESCRIPTION
    Detiene y desregistra la tarea del helper, elimina la cuenta local dedicada, borra el
    estado del helper y los ficheros propios en ``C:\ProgramData\AIGate``. No toca el
    checkout ni el entorno virtual: la instalación sin privilegios se retira borrando
    ``.venv`` y ``var`` a mano. Cada paso pide confirmación salvo con ``-Force``.

.PARAMETER Target
    Directorio de instalación del helper; por defecto ``C:\ProgramData\AIGate``.

.PARAMETER Account
    Cuenta local dedicada que se elimina.

.PARAMETER TaskName
    Nombre de la tarea programada que se desregistra.

.PARAMETER Force
    No pide confirmación (para automatización ya autorizada).

.EXAMPLE
    pwsh -File scripts\windows\uninstall.ps1

.NOTES
    Solo Windows. El equivalente en Linux es ``sudo scripts/enforcer_install.sh uninstall``.
    Con ``-WhatIf`` muestra lo que retiraría sin tocar nada.
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
    [string]$Target = 'C:\ProgramData\AIGate',
    [string]$Account = 'aigate-agent',
    [string]$TaskName = 'AIGate Enforcer',
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Test-Elevated {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object System.Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Elevated)) {
    throw 'uninstall.ps1 requiere una consola elevada (Ejecutar como administrador)'
}

function Confirm-Step {
    param([string]$Description)
    if ($Force) {
        return $true
    }
    return $PSCmdlet.ShouldContinue($Description, 'Retirar AIGate')
}

Write-Host "Se retirarán la tarea '$TaskName', la cuenta '$Account' y $Target"
if ($WhatIfPreference) {
    Write-Host 'Simulación (-WhatIf): solo se muestra lo que se retiraría; no se cambia nada.'
}
elseif (-not (Confirm-Step '¿Retirar el helper, la cuenta dedicada y su estado?')) {
    Write-Host 'Cancelado: no se ha cambiado nada.'
    return
}

$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($task) {
    if ($PSCmdlet.ShouldProcess($TaskName, 'detener y desregistrar la tarea del helper')) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "Tarea '$TaskName' retirada"
    }
}
else {
    Write-Host "La tarea '$TaskName' no existe; nada que desregistrar"
}

$user = Get-LocalUser -Name $Account -ErrorAction SilentlyContinue
if ($user) {
    if ($PSCmdlet.ShouldProcess($Account, 'eliminar la cuenta local dedicada')) {
        Remove-LocalUser -Name $Account
        Write-Host "Cuenta '$Account' eliminada"
    }
}
else {
    Write-Host "La cuenta '$Account' no existe; nada que eliminar"
}

if (Test-Path $Target) {
    if ($PSCmdlet.ShouldProcess($Target, 'borrar estado y ficheros del helper')) {
        Get-ChildItem -Path $Target -Recurse -File -Force |
            ForEach-Object { $_.IsReadOnly = $false }
        Remove-Item -Path $Target -Recurse -Force
        Write-Host "Directorio $Target retirado"
    }
}
else {
    Write-Host "El directorio $Target no existe; nada que borrar"
}

Write-Host ''
Write-Host 'Retirada terminada.'
Write-Host 'Quedan en el checkout (instalación sin privilegios):'
Write-Host '  * .venv            → entorno virtual'
Write-Host '  * var\console      → diario de operaciones de la consola'
Write-Host '  * var\policy       → almacén de políticas del laboratorio'
