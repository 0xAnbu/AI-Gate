#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
.SYNOPSIS
    Instala el helper privilegiado de AIGate en Windows (requiere Administrador).

.DESCRIPTION
    Deja en ``C:\ProgramData\AIGate`` la copia de los módulos privilegiados, crea la cuenta
    local dedicada con la que se ejecutan los agentes (``aigate-agent``), guarda su
    contraseña en un fichero con ACL restringida, genera ``enforcer.json`` (formato 1 de
    Windows: ``authorized_sid``, ``state_dir``, ``pipe_name`` y ``agents.lab-agent`` con
    ``scope_sid``/``account``) y registra la tarea de arranque que sirve el named pipe.
    Termina mostrando y verificando la ACL resultante.

    El helper lee su configuración de ``<Target>\enforcer.json`` y sirve el pipe
    ``pipe_name``; la consola se conecta con ``PipeTransport`` y el SID autorizado. Nada de
    esto ocurre durante el desarrollo: **este script no se ejecuta en Linux** y no hay
    ninguna máquina Windows en el repositorio.

.PARAMETER Target
    Directorio de instalación; por defecto ``C:\ProgramData\AIGate``.

.PARAMETER Account
    Nombre de la cuenta local dedicada a los agentes; por defecto ``aigate-agent``.

.PARAMETER AuthorizedAccount
    Cuenta que puede hablar con el helper; por defecto el usuario que ejecuta el script.

.PARAMETER AgentAccount
    Cuenta local que acota el ámbito de filtrado; por defecto la dedicada.

.PARAMETER PipeName
    Nombre del named pipe del helper.

.PARAMETER TaskName
    Nombre de la tarea programada de arranque.

.EXAMPLE
    pwsh -File scripts\windows\install-helper.ps1 -AuthorizedAccount 'LAB\operador'

.NOTES
    Solo Windows. El equivalente en Linux es ``sudo scripts/enforcer_install.sh install``.
    Con ``-WhatIf`` se muestra lo que se haría sin crear cuentas, ficheros ni tareas.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Target = 'C:\ProgramData\AIGate',
    [string]$Account = 'aigate-agent',
    [string]$AuthorizedAccount = '',
    [string]$AgentAccount = '',
    [ValidatePattern('^[a-zA-Z0-9._-]{1,128}$')]
    [string]$PipeName = 'aigate-enforcer',
    [string]$TaskName = 'AIGate Enforcer'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$SourcePackage = Join-Path $RepoRoot 'src\aigate'
$VenvPython = Join-Path $RepoRoot '.venv\Scripts\python.exe'
$StateDir = Join-Path $Target 'state'
$SecretsDir = Join-Path $Target 'secrets'
$CredentialFile = Join-Path $SecretsDir 'agent-credential.txt'
$ConfigPath = Join-Path $Target 'enforcer.json'
$HelperModule = 'aigate.enforcement.winhelper'
$AdminsSid = 'S-1-5-32-544'
$SystemSid = 'S-1-5-18'
$BroadSids = @('S-1-1-0', 'S-1-5-11', 'S-1-5-4', 'S-1-5-32-545', 'S-1-5-32-546')
# Máscara de derechos que permiten modificar el contenido o sus permisos.
$WriteRights = [System.Security.AccessControl.FileSystemRights]::Write -bor
    [System.Security.AccessControl.FileSystemRights]::Modify -bor
    [System.Security.AccessControl.FileSystemRights]::FullControl

function New-SidRule {
    param([string]$Sid, [string]$Rights, [string]$Inheritance = 'None')
    $identity = New-Object System.Security.Principal.SecurityIdentifier($Sid)
    $kind = [System.Security.AccessControl.AccessControlType]::Allow
    return New-Object System.Security.AccessControl.FileSystemAccessRule(
        $identity, $Rights, $Inheritance, 'None', $kind)
}

function New-AccountRule {
    param([string]$Name, [string]$Rights, [string]$Inheritance = 'None')
    $kind = [System.Security.AccessControl.AccessControlType]::Allow
    return New-Object System.Security.AccessControl.FileSystemAccessRule(
        $Name, $Rights, $Inheritance, 'None', $kind)
}

function Test-Elevated {
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object System.Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-AccountSid {
    param([string]$Name)
    $account = New-Object System.Security.Principal.NTAccount($Name)
    return $account.Translate([System.Security.Principal.SecurityIdentifier]).Value
}

function New-RandomPassword {
    param([int]$Length = 32)
    $alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#%+-_'
    $bytes = New-Object 'byte[]' $Length
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($bytes)
    }
    finally {
        $generator.Dispose()
    }
    $chars = foreach ($value in $bytes) {
        $alphabet[$value % $alphabet.Length]
    }
    return -join $chars
}

function Restrict-Path {
    # Deja control total solo a Administradores y SYSTEM; el resto, sin acceso.
    param([string]$Path, [string]$ReadAccount = '')
    $acl = New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $inherit = 'ContainerInherit,ObjectInherit'
    $acl.AddAccessRule((New-SidRule -Sid $AdminsSid -Rights 'FullControl' -Inheritance $inherit))
    $acl.AddAccessRule((New-SidRule -Sid $SystemSid -Rights 'FullControl' -Inheritance $inherit))
    if ($ReadAccount) {
        $acl.AddAccessRule((New-AccountRule -Name $ReadAccount -Rights 'ReadAndExecute' `
                    -Inheritance $inherit))
    }
    Set-Acl -Path $Path -AclObject $acl
}

function Show-Acl {
    param([string]$Path)
    Write-Host "ACL de $Path"
    foreach ($rule in (Get-Acl -Path $Path).Access) {
        $sid = $rule.IdentityReference.Translate(
            [System.Security.Principal.SecurityIdentifier]).Value
        $mark = if (($rule.FileSystemRights -band $WriteRights) -ne 0) { 'escritura' }
            else { 'solo lectura' }
        Write-Host ("  {0} [{1}] {2} ({3})" -f $rule.IdentityReference, $sid,
            $rule.FileSystemRights, $mark)
    }
}

function Assert-RestrictedAcl {
    # Falla si un principio amplio conserva escritura sobre el directorio o su contenido.
    param([string]$Path)
    $problems = @()
    foreach ($rule in (Get-Acl -Path $Path).Access) {
        $sid = $rule.IdentityReference.Translate(
            [System.Security.Principal.SecurityIdentifier]).Value
        if ($BroadSids -notcontains $sid) {
            continue
        }
        if ($rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) {
            continue
        }
        if (($rule.FileSystemRights -band $WriteRights) -ne 0) {
            $problems += "$sid conserva escritura en $Path ($($rule.FileSystemRights))"
        }
    }
    if ($problems.Count -gt 0) {
        throw ("ACL demasiado amplia: " + ($problems -join '; '))
    }
}

if (-not (Test-Elevated)) {
    throw 'install-helper.ps1 requiere una consola elevada (Ejecutar como administrador)'
}
if (-not (Test-Path $SourcePackage)) {
    throw "no se encuentra el paquete a copiar: $SourcePackage"
}
if (-not (Test-Path $VenvPython)) {
    throw "falta ${VenvPython}: ejecuta antes scripts\windows\install.ps1"
}
if (-not $AuthorizedAccount) {
    $AuthorizedAccount = "$env:USERDOMAIN\$env:USERNAME"
}
if (-not $AgentAccount) {
    $AgentAccount = $Account
}

$authorizedSid = Get-AccountSid $AuthorizedAccount

if ($PSCmdlet.ShouldProcess($Target, 'crear directorios del helper')) {
    foreach ($path in @($Target, $StateDir, $SecretsDir)) {
        New-Item -ItemType Directory -Force -Path $path | Out-Null
    }
    Restrict-Path -Path $Target -ReadAccount $AuthorizedAccount
    Restrict-Path -Path $StateDir
    Restrict-Path -Path $SecretsDir
}

if ($PSCmdlet.ShouldProcess((Join-Path $Target 'aigate'), 'copiar los módulos privilegiados')) {
    $destination = Join-Path $Target 'aigate'
    if (Test-Path $destination) {
        Remove-Item -Recurse -Force $destination
    }
    Copy-Item -Path $SourcePackage -Destination $destination -Recurse -Force
    Get-ChildItem -Path $destination -Recurse -File |
        Where-Object { $_.Name -ne 'enforcer.json' } |
        ForEach-Object { $_.IsReadOnly = $true }
    Restrict-Path -Path $destination
}

$credential = $null
if (-not (Get-LocalUser -Name $Account -ErrorAction SilentlyContinue)) {
    if ($PSCmdlet.ShouldProcess($Account, 'crear la cuenta local dedicada')) {
        $password = New-RandomPassword
        $credential = ConvertTo-SecureString -String $password -AsPlainText -Force
        New-LocalUser -Name $Account -Password $credential -AccountNeverExpires `
            -PasswordNeverExpires -UserMayNotChangePassword `
            -Description 'AIGate: cuenta dedicada al ámbito de filtrado (no interactiva)' | Out-Null
        Set-Content -Path $CredentialFile -Value $password -Encoding UTF8 -NoNewline
        Restrict-Path -Path $SecretsDir
        Write-Host "Cuenta '$Account' creada; contraseña en $CredentialFile (solo Administradores)"
    }
}
else {
    Write-Host "La cuenta '$Account' ya existe; no se modifica su contraseña"
}

$agentSid = Get-AccountSid $AgentAccount

$config = [ordered]@{
    format           = 1
    authorized_sid   = $authorizedSid
    state_dir        = $StateDir
    pipe_name        = $PipeName
    platform         = 'windows'
    agents           = [ordered]@{
        'lab-agent' = [ordered]@{
            scope_sid = $agentSid
            account   = $AgentAccount
        }
    }
}

if ($PSCmdlet.ShouldProcess($ConfigPath, 'escribir enforcer.json')) {
    $config | ConvertTo-Json -Depth 6 | Set-Content -Path $ConfigPath -Encoding UTF8
    $acl = Get-Acl -Path $ConfigPath
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule((New-SidRule -Sid $AdminsSid -Rights 'FullControl'))
    $acl.AddAccessRule((New-SidRule -Sid $SystemSid -Rights 'FullControl'))
    $acl.AddAccessRule((New-AccountRule -Name $AuthorizedAccount -Rights 'Read'))
    Set-Acl -Path $ConfigPath -AclObject $acl
    Write-Host "Configuración escrita en $ConfigPath"
}

$helperAction = New-ScheduledTaskAction -Execute $VenvPython `
    -Argument "-m $HelperModule" -WorkingDirectory $Target
$helperTrigger = New-ScheduledTaskTrigger -AtStartup
$helperPrincipal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' `
    -LogonType ServiceAccount -RunLevel Highest
$helperSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -StartWhenAvailable

if ($PSCmdlet.ShouldProcess($TaskName, 'registrar la tarea de arranque del helper')) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName $TaskName -Action $helperAction `
        -Trigger $helperTrigger -Principal $helperPrincipal -Settings $helperSettings `
        -Description 'AIGate: helper privilegiado por named pipe' | Out-Null
    Write-Host "Tarea '$TaskName' registrada (SYSTEM, al arrancar)"
}

Write-Host ''
Write-Host 'Verificación:'
Write-Host "  cuenta dedicada:        $Account ($agentSid)"
Write-Host "  SID autorizado:         $authorizedSid ($AuthorizedAccount)"
Write-Host "  named pipe:             $PipeName"
Write-Host "  estado:                 $StateDir"
Write-Host "  configuración:          $ConfigPath"
Write-Host "  identidad SYSTEM:       $SystemSid"
Show-Acl -Path $Target
Assert-RestrictedAcl -Path $Target
Write-Host 'ACL restringida: solo Administradores y SYSTEM pueden escribir.' -ForegroundColor Green
Write-Host ''
Write-Host 'Siguiente paso: pwsh -File scripts\windows\smoke-test.ps1'
