<#
.SYNOPSIS
    Sesion ETW de eventos de red del kernel para AIGate (Windows 10/11, PowerShell 5.1+).

.DESCRIPTION
    Arranca o para una sesion ETW ad-hoc sobre el proveedor Microsoft-Windows-Kernel-Network
    ({7DD42A49-5329-4832-8DFD-43D979153A88}) y, opcionalmente, Microsoft-Windows-DNS-Client
    ({1C95126E-7EEA-49A9-A3FE-A378B03DDB4D}). Se usan logman (sesion) y tracerpt
    (conversion): las dos herramientas vienen con Windows y no hay dependencias externas.

    Con -Start crea la sesion y deja el rastro en un fichero .etl dentro de -OutDir.
    Con -Stop para la sesion, convierte el ultimo .etl con tracerpt y escribe un CSV
    normalizado cuya ruta se devuelve por la salida estandar.

    Cabecera del CSV normalizado (ts en segundos epoch con fraccion decimal):
        ts,pid,proto,local_addr,local_port,remote_addr,remote_port,state

    El CSV crudo de tracerpt se conserva como '<etl>.raw.csv' porque los nombres de columna
    del proveedor cambian entre compilaciones de Windows; el normalizado es el que lee
    aigate.capture.winobs.parse_etw_csv, que tambien admite los alias del crudo.

.PARAMETER Start
    Arranca la sesion ETW.

.PARAMETER Stop
    Para la sesion ETW y convierte el ultimo .etl de -OutDir.

.PARAMETER OutDir
    Directorio de trabajo para el .etl y el .csv. Por defecto C:\ProgramData\AIGate\captures.

.PARAMETER Name
    Nombre de la sesion ETW. Por defecto AIGate-Network.

.PARAMETER IncludeDns
    Anade el proveedor Microsoft-Windows-DNS-Client a la sesion.

.EXAMPLE
    .\etw_collect.ps1 -Start

.EXAMPLE
    .\etw_collect.ps1 -Stop -OutDir C:\ProgramData\AIGate\captures
#>
[CmdletBinding()]
param(
    [switch]$Start,
    [switch]$Stop,
    [string]$OutDir = 'C:\ProgramData\AIGate\captures',
    [string]$Name = 'AIGate-Network',
    [switch]$IncludeDns
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# GUID de los proveedores; los dos son proveedores del sistema, no se registran.
$KernelNetworkProvider = '{7DD42A49-5329-4832-8DFD-43D979153A88}'
$DnsClientProvider = '{1C95126E-7EEA-49A9-A3FE-A378B03DDB4D}'
# Todas las palabras clave: la sesion recoge todos los eventos del proveedor.
$KeywordAny = '0xFFFFFFFFFFFFFFFF'
$NormalizedHeader = 'ts,pid,proto,local_addr,local_port,remote_addr,remote_port,state'
$Stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')

function Test-Elevated {
    # Las sesiones de traza del kernel exigen token de administrador.
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-Field {
    # Primer valor no vacio de la fila entre los nombres candidatos.
    param($Row, [string[]]$Names)
    foreach ($candidate in $Names) {
        $property = $Row.PSObject.Properties[$candidate]
        if (($null -ne $property) -and ($null -ne $property.Value)) {
            $text = [string]$property.Value
            if ($text -ne '') { return $text }
        }
    }
    return $null
}

function ConvertTo-Epoch {
    # tracerpt puede escribir la marca de tiempo como numero o como fecha localizada.
    param([string]$Text)
    $seconds = 0.0
    $styles = [Globalization.NumberStyles]::Float
    $invariant = [Globalization.CultureInfo]::InvariantCulture
    if ([double]::TryParse($Text, $styles, $invariant, [ref]$seconds)) { return $seconds }
    $parsed = [datetimeoffset]::MinValue
    if ([datetimeoffset]::TryParse($Text, [ref]$parsed)) {
        return $parsed.ToUnixTimeMilliseconds() / 1000.0
    }
    return $null
}

function Convert-EtwCsv {
    # Normaliza el CSV crudo de tracerpt a la cabecera documentada.
    param([string]$Source, [string]$Destination)
    $rows = New-Object System.Collections.Generic.List[object]
    foreach ($row in (Import-Csv -LiteralPath $Source)) {
        $ts = ConvertTo-Epoch -Text (Get-Field -Row $row -Names @('TimeStamp', 'Timestamp', 'Time'))
        if ($null -eq $ts) { continue }
        $proto = Get-Field -Row $row -Names @('Proto', 'Protocol')
        $localAddress = Get-Field -Row $row -Names @('LocalAddr', 'LocalAddress', 'saddr')
        $localPort = Get-Field -Row $row -Names @('LocalPort', 'sport')
        $remoteAddress = Get-Field -Row $row -Names @('RemoteAddr', 'RemoteAddress', 'daddr')
        $remotePort = Get-Field -Row $row -Names @('RemotePort', 'dport')
        if (($null -eq $proto) -or ($null -eq $localAddress) -or ($null -eq $localPort)) { continue }
        if (($null -eq $remoteAddress) -or ($null -eq $remotePort)) { continue }
        $rows.Add([pscustomobject]@{
            ts          = $ts
            pid         = (Get-Field -Row $row -Names @('PID', 'ProcessId'))
            proto       = $proto
            local_addr  = $localAddress
            local_port  = $localPort
            remote_addr = $remoteAddress
            remote_port = $remotePort
            state       = (Get-Field -Row $row -Names @('State', 'TcpState'))
        })
    }
    if ($rows.Count -eq 0) {
        Set-Content -LiteralPath $Destination -Value $NormalizedHeader -Encoding UTF8
        return
    }
    $rows | Export-Csv -LiteralPath $Destination -NoTypeInformation -Encoding UTF8
}

if ($Start -and $Stop) { throw 'Usa -Start o -Stop, no los dos a la vez.' }
if ((-not $Start) -and (-not $Stop)) { throw 'Indica -Start para arrancar o -Stop para parar.' }
if (-not (Test-Elevated)) { throw 'La sesion ETW requiere una consola elevada (administrador).' }
if (-not (Test-Path -LiteralPath $OutDir)) {
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
}

if ($Start) {
    $etl = Join-Path $OutDir ('aigate-network-{0}.etl' -f $Stamp)
    $arguments = @('start', $Name, '-p', $KernelNetworkProvider, $KeywordAny, '-o', $etl, '-ets')
    if ($IncludeDns) {
        $arguments += @('-p', $DnsClientProvider, $KeywordAny)
    }
    & logman @arguments
    if ($LASTEXITCODE -ne 0) { throw ('logman start fallo con codigo {0}' -f $LASTEXITCODE) }
    Write-Output ('Sesion ETW {0} activa; ETL: {1}' -f $Name, $etl)
    exit 0
}

& logman stop $Name -ets
if ($LASTEXITCODE -ne 0) { throw ('logman stop fallo con codigo {0}' -f $LASTEXITCODE) }

$latest = Get-ChildItem -LiteralPath $OutDir -Filter 'aigate-network-*.etl' |
    Sort-Object -Property LastWriteTime -Descending |
    Select-Object -First 1
if ($null -eq $latest) { throw ('No hay ningun .etl en {0}' -f $OutDir) }

$raw = [IO.Path]::ChangeExtension($latest.FullName, '.raw.csv')
$csv = [IO.Path]::ChangeExtension($latest.FullName, '.csv')
& tracerpt $latest.FullName -of CSV -o $raw -y
if ($LASTEXITCODE -ne 0) { throw ('tracerpt fallo con codigo {0}' -f $LASTEXITCODE) }
Convert-EtwCsv -Source $raw -Destination $csv
Write-Output $csv
