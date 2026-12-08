#Requires -Version 5.1
<#
.SYNOPSIS
    Instala lo que falte y arranca AIGate con un solo comando, como usuario ordinario.

.DESCRIPTION
    Equivalente Windows de ``linux-launcher.sh``. Hace solo lo que falta, en orden:

    1. comprueba que no se ejecuta con privilegios (la consola es del usuario);
    2. comprueba el puerto de la consola: si ya responde la de este checkout, no duplica;
    3. busca un Python 3.14 y crea ``.venv`` con ``install.ps1`` si no existe, si está
       incompleto o si cambian ``requirements.txt``/``pyproject.toml``;
    4. prepara el demostrador con ``lab.ps1 -NoServer`` (almacén de políticas y fixtures)
       solo si el almacén no tiene revisiones, para no añadir ruido al trabajo del operador;
    5. avisa de las herramientas opcionales que falten (``zeek``, ``pktmon``) sin instalar
       nada;
    6. arranca la consola con ``run.ps1`` en ``127.0.0.1:<puerto>`` y anuncia la URL.

    No usa privilegios, no toca el firewall, no aplica reglas de red y no descarga ni ejecuta
    scripts remotos. La preparación privilegiada (WFP, cuenta dedicada, Named Pipe) es un paso
    administrativo SEPARADO: ``install-helper.ps1``. Este launcher no lo duplica ni lo ejecuta.

.PARAMETER Port
    Puerto de la consola; por defecto 8501. Debe estar entre 1024 y 65535.

.PARAMETER NoDemo
    No prepara el demostrador: arranca la consola con los datos que ya haya.

.PARAMETER ForceDemo
    Prepara el demostrador aunque el almacén ya tenga revisiones (añade la revisión de
    demostración al almacén existente).

.PARAMETER PythonCommand
    Intérprete con el que crear ``.venv``; por defecto se busca ``python`` y luego ``py -3.14``.

.EXAMPLE
    pwsh -File windows-launcher.ps1

.EXAMPLE
    pwsh -File windows-launcher.ps1 -Port 8502 -NoDemo

.NOTES
    No requiere Administrador ni credenciales de IA. Con ``-WhatIf`` se muestra lo que se haría
    sin crear ni modificar nada. El equivalente en Linux es ``bash linux-launcher.sh``.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [int]$Port = 8501,
    [switch]$NoDemo,
    [switch]$ForceDemo,
    [string]$PythonCommand = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path $PSScriptRoot).Path
$VenvRoot = Join-Path $RepoRoot '.venv'
$VenvPython = Join-Path $VenvRoot 'Scripts\python.exe'
$StampPath = Join-Path $VenvRoot '.aigate-requirements.sha256'
$RequiredVersion = '3.14'
$HealthPath = '/api/v1/system/health'

function Stop-Launcher {
    param([string]$Message)
    Write-Host "windows-launcher: $Message" -ForegroundColor Red
    exit 1
}

function Write-Step {
    param([string]$Message)
    Write-Host "windows-launcher: $Message"
}

function Write-Warning2 {
    param([string]$Message)
    Write-Host "windows-launcher: AVISO: $Message" -ForegroundColor Yellow
}

function Test-Elevated {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# --- entorno Python ---------------------------------------------------------------------------

function Get-Python314 {
    <#
        Devuelve la ruta del ejecutable de un Python 3.14. ``install.ps1`` recibe una ruta, no
        una orden, porque no puede reenviar argumentos al lanzador ``py``.
    #>
    $candidates = @()
    if ($PythonCommand) { $candidates += @{ Command = $PythonCommand; Arguments = @() } }
    $candidates += @{ Command = 'python'; Arguments = @() }
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $candidates += @{ Command = 'py'; Arguments = @('-3.14') }
    }
    foreach ($candidate in $candidates) {
        $exe = ''
        try {
            $exe = (& $candidate.Command @($candidate.Arguments) -c 'import sys; print(sys.executable)' 2>$null)
        }
        catch {
            continue
        }
        if ($LASTEXITCODE -ne 0 -or -not $exe) { continue }
        $exe = "$exe".Trim()
        try {
            $version = (& $exe -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null)
        }
        catch {
            continue
        }
        if ($LASTEXITCODE -eq 0 -and "$version".Trim() -eq $RequiredVersion) {
            return $exe
        }
    }
    return ''
}

function Test-VenvComplete {
    param([string]$Python)
    if (-not (Test-Path $Python)) { return $false }
    & $Python -c 'import joblib, numpy, pandas, sklearn, streamlit, yaml, aigate' 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Get-DepsStamp {
    $hashes = @()
    foreach ($name in @('requirements.txt', 'pyproject.toml')) {
        $path = Join-Path $RepoRoot $name
        if (Test-Path $path) {
            $hashes += (Get-FileHash -Algorithm SHA256 -Path $path).Hash
        }
    }
    return ($hashes -join ':')
}

function Invoke-Install {
    param([string]$Python)
    Write-Step 'instalando el entorno Python (install.ps1, sin privilegios)'
    try {
        & (Join-Path $RepoRoot 'scripts\windows\install.ps1') -PythonCommand $Python `
            -WhatIf:$WhatIfPreference
    }
    catch {
        Stop-Launcher "la instalación del entorno falló: $($_.Exception.Message). Corrige la causa y repite; si el entorno quedó a medias, borra .venv."
    }
    if (-not $WhatIfPreference) {
        Set-Content -Path $StampPath -Value (Get-DepsStamp) -Encoding ASCII -NoNewline
    }
}

function Install-Environment {
    if (-not (Test-Path $VenvPython)) {
        Write-Step 'no hay .venv: se crea con install.ps1'
        $python = Get-Python314
        if (-not $python) {
            Stop-Launcher "no encuentro Python $RequiredVersion. Instálalo y añádelo al PATH, o indica el intérprete con -PythonCommand."
        }
        Write-Step "Python ${RequiredVersion}: $python"
        Invoke-Install -Python $python
        if ($WhatIfPreference) { return }
        if (-not (Test-VenvComplete -Python $VenvPython)) {
            Stop-Launcher 'tras instalar, el entorno no importa joblib/numpy/pandas/scikit-learn/streamlit/PyYAML/aigate. Revisa el error de pip anterior; si persiste, borra .venv y repite.'
        }
        Write-Step 'entorno Python listo'
        return
    }

    $version = (& $VenvPython -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null)
    if ($LASTEXITCODE -ne 0) {
        Stop-Launcher ".venv existe pero no contiene un entorno válido ($VenvPython). No lo borro automáticamente: podría contener datos. Recuperación: Remove-Item -Recurse -Force .venv y repite el comando."
    }
    if ("$version".Trim() -ne $RequiredVersion) {
        Stop-Launcher ".venv usa Python $("$version".Trim()) y el proyecto exige $RequiredVersion. Recuperación: Remove-Item -Recurse -Force .venv y repite el comando."
    }

    $stamp = ''
    if (Test-Path $StampPath) {
        $raw = Get-Content -Path $StampPath -Raw
        if ($raw) { $stamp = "$raw".Trim() }
    }
    if ($stamp -eq (Get-DepsStamp) -and (Test-VenvComplete -Python $VenvPython)) {
        Write-Step 'dependencias ya instaladas y verificadas (requirements.txt/pyproject.toml sin cambios)'
        return
    }
    if (Test-VenvComplete -Python $VenvPython) {
        Write-Step 'el entorno importa el paquete pero cambió el fichero de dependencias: se revisa con pip'
    }
    Invoke-Install -Python $VenvPython
    if (-not (Test-VenvComplete -Python $VenvPython)) {
        Stop-Launcher 'tras instalar, el entorno no importa joblib/numpy/pandas/scikit-learn/streamlit/PyYAML/aigate. Revisa el error de pip anterior; si persiste, borra .venv y repite.'
    }
    Write-Step 'entorno Python listo'
}

# --- puerto y consola -------------------------------------------------------------------------

function Get-ListenerPid {
    try {
        $connection = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop |
            Select-Object -First 1
        return [int]$connection.OwningProcess
    }
    catch {
        return 0
    }
}

function Test-ConsoleHealth {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 `
            -Uri "http://127.0.0.1:$Port$HealthPath"
        return $response.StatusCode -eq 200
    }
    catch {
        return $false
    }
}

function Get-ProcessCommandLine {
    param([int]$ProcessId)
    try {
        $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
        if (-not $process) { return '' }
        return "$($process.CommandLine)"
    }
    catch {
        return ''
    }
}

function Get-ProcessName {
    param([int]$ProcessId)
    try {
        return (Get-Process -Id $ProcessId -ErrorAction Stop).ProcessName
    }
    catch {
        return 'desconocido'
    }
}

function Assert-FrontendArtifact {
    <#
        El servidor sirve la consola compilada; sin artefacto no hay interfaz que abrir.
        Un clon de la rama distribuida lo trae versionado; en desarrollo se compila.
    #>
    $manifest = Join-Path $RepoRoot 'frontend\dist\aigate-build.json'
    if (Test-Path $manifest) { return }
    Stop-Launcher ("faltan los recursos compilados del frontend ($manifest). " +
        'Usa un clon de la rama distribuida o compílalos: cd frontend; npm ci; npm run build')
}

function Test-OurConsole {
    param([int]$ProcessId)
    if ($ProcessId -le 0) { return $false }
    $commandLine = Get-ProcessCommandLine -ProcessId $ProcessId
    if (-not $commandLine) { return $false }
    return ($commandLine -match 'aigate\.api')
}

function Assert-PortAvailable {
    <#
        ``$true`` si hay que arrancar la consola; ``$false`` si la de este checkout ya responde.
    #>
    $owner = Get-ListenerPid
    if ($owner -le 0) {
        if (Test-ConsoleHealth) {
            Stop-Launcher "el puerto $Port responde por HTTP pero no puedo identificar el proceso. Elige otro puerto: -Port 8502"
            return $false
        }
        return $true
    }
    if (Test-OurConsole -ProcessId $owner) {
        Write-Step "la consola de este checkout ya está en marcha (pid $owner):"
        Write-Step "  http://127.0.0.1:$Port   (salud: http://127.0.0.1:$Port$HealthPath)"
        $hint = "no arranco una segunda instancia. Para pararla: Stop-Process -Id ${owner} (o Ctrl+C en su terminal)."
        Write-Step $hint
        return $false
    }
    $name = Get-ProcessName -ProcessId $owner
    Stop-Launcher "el puerto $Port ya está ocupado por el proceso $owner ($name). Opciones: otro puerto (-Port 8502) o ver quién escucha (Get-NetTCPConnection -LocalPort $Port -State Listen)."
    return $false
}

# --- demostrador y herramientas opcionales ----------------------------------------------------

function Get-PolicyStore {
    if ($env:AIGATE_POLICY_STORE) { return $env:AIGATE_POLICY_STORE }
    return (Join-Path $RepoRoot 'var\policy')
}

function Test-StoreHasRevisions {
    param([string]$Python)
    $store = Get-PolicyStore
    try {
        $raw = (& $Python -m aigate.policy --store $store status 2>$null) -join "`n"
    }
    catch {
        return $false
    }
    if ($LASTEXITCODE -ne 0 -or -not $raw) { return $false }
    try {
        $status = $raw | ConvertFrom-Json
    }
    catch {
        return $false
    }
    return ($null -ne $status.saved_revision)
}

function Initialize-Demo {
    if ($NoDemo) {
        Write-Step 'demo omitido (-NoDemo): la consola arranca sin preparar datos'
        return
    }
    $python = if (Test-Path $VenvPython) { $VenvPython } else { 'python' }
    if ((Test-StoreHasRevisions -Python $python) -and -not $ForceDemo) {
        Write-Step 'el almacén de políticas ya tiene revisiones: no lo toco (usa -ForceDemo para añadir la de demostración)'
        return
    }
    Write-Step 'preparando el demostrador (almacén de políticas y fixtures, sin privilegios)'
    & (Join-Path $RepoRoot 'scripts\windows\lab.ps1') -NoServer -StoreDir (Get-PolicyStore) -WhatIf:$WhatIfPreference
    Write-Step 'demostrador listo'
}

function Show-SystemTools {
    $missing = @()
    foreach ($tool in @('zeek', 'pktmon')) {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { $missing += $tool }
    }
    if ($missing.Count -gt 0) {
        Write-Warning2 ("faltan herramientas opcionales: " + ($missing -join ', ') +
            '. La consola, el motor de políticas y el demostrador funcionan igual; capturar' +
            ' tráfico real en Windows requiere pktmon (incluido en Windows 11) y Zeek para' +
            ' procesar el PCAP. No se instala nada aquí.')
    }
    Write-Step 'aplicar reglas de red es un paso aparte y con Administrador: scripts\windows\install-helper.ps1'
}

# --- principal ---------------------------------------------------------------------------------

if ($Port -lt 1024 -or $Port -gt 65535) {
    Stop-Launcher '-Port debe estar entre 1024 y 65535 (por debajo haría falta ser Administrador, y la consola se ejecuta siempre como usuario ordinario)'
}
$isWindowsHost = $true
if (Test-Path Variable:\IsWindows) { $isWindowsHost = $IsWindows }
if (-not $isWindowsHost) {
    Stop-Launcher 'este launcher es para Windows; en Linux o macOS usa bash linux-launcher.sh'
}

if (Test-Elevated) {
    if (-not $WhatIfPreference) {
        Stop-Launcher 'este comando se ejecuta como usuario ordinario, nunca como Administrador: crea .venv y arranca la consola en tu cuenta. La preparación privilegiada del laboratorio es un paso aparte (install-helper.ps1).'
    }
    Write-Warning2 'sesión elevada: con -WhatIf solo se simula, no se arranca nada. La consola real se ejecuta como usuario ordinario.'
}

Write-Step "sistema: Windows $([Environment]::OSVersion.Version) (PowerShell $($PSVersionTable.PSVersion))"
Write-Step "checkout: $RepoRoot"

if (-not (Assert-PortAvailable)) {
    # La consola de este checkout ya responde: éxito sin arrancar nada.
    exit 0
}
Install-Environment
Show-SystemTools
Initialize-Demo

Write-Step "consola: http://127.0.0.1:$Port   (salud: http://127.0.0.1:$Port$HealthPath)"
Write-Step 'sin reglas de red: la consola lee, simula y registra; aplicar en el laboratorio es el paso administrativo install-helper.ps1'
Write-Step 'Ctrl+C para parar'

Assert-FrontendArtifact

& (Join-Path $RepoRoot 'scripts\windows\run.ps1') -Port $Port -Transport 'pipe' -WhatIf:$WhatIfPreference
if (-not $WhatIfPreference) {
    exit $LASTEXITCODE
}
# Simulación: el código de salida no puede heredar el de las sondas (p. ej. `policy status`
# sobre un almacén que aún no existe devuelve 1 y no es un fallo del launcher).
exit 0
