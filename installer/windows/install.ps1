<#
.SYNOPSIS
  Downloads the latest Inkwell PDF installer for Windows, checks it, and runs it.

.DESCRIPTION
  Fetches Inkwell-PDF-Setup.exe and SHA256SUMS from the latest GitHub release, refuses to go on unless the
  installer's SHA-256 matches, then starts the installer. The installer itself is the wizard: it asks whether
  to install for you or for everyone, where to install, and offers to make Inkwell your default PDF app.

.PARAMETER Silent
  Install without the wizard (/S): just for you, in the default folder.

.PARAMETER AllUsers
  With -Silent: install for everyone on this computer (Windows asks for administrator approval).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Silent
#>
[CmdletBinding()]
param(
  [switch]$Silent,
  [switch]$AllUsers
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is many times faster without its progress bar

$Base = 'https://github.com/NexusSin/inkwell-pdf-reader-and-editor/releases/latest/download'
$SetupName = 'Inkwell-PDF-Setup.exe'

# Windows PowerShell 5.1 may still default to TLS 1.0; GitHub needs 1.2 or later.
if ($PSVersionTable.PSVersion.Major -lt 6) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
}

if (-not [Environment]::Is64BitOperatingSystem) {
  throw 'Inkwell PDF needs 64-bit Windows.'
}

$Work = Join-Path ([IO.Path]::GetTempPath()) ('inkwell-pdf-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Work | Out-Null
try {
  $Sums = Join-Path $Work 'SHA256SUMS'
  $Setup = Join-Path $Work $SetupName

  Write-Host 'Downloading the checksums...'
  Invoke-WebRequest -Uri "$Base/SHA256SUMS" -OutFile $Sums -UseBasicParsing
  Write-Host "Downloading $SetupName (about 100 MB)..."
  Invoke-WebRequest -Uri "$Base/$SetupName" -OutFile $Setup -UseBasicParsing

  # SHA256SUMS lines look like "<64 hex digits>  <file name>" (sha256sum's format; a "*" may mark binary mode).
  $Expected = $null
  foreach ($Line in Get-Content -LiteralPath $Sums) {
    if ($Line -match '^\s*([0-9A-Fa-f]{64})\s+\*?(.+?)\s*$' -and $Matches[2] -eq $SetupName) {
      $Expected = $Matches[1].ToLowerInvariant()
      break
    }
  }
  if (-not $Expected) {
    throw "SHA256SUMS has no entry for $SetupName, so it can't be checked. Nothing was installed."
  }
  $Actual = (Get-FileHash -LiteralPath $Setup -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($Actual -ne $Expected) {
    throw "The checksum of $SetupName does not match SHA256SUMS, so nothing was installed.`nExpected: $Expected`nGot:      $Actual"
  }
  Write-Host "Checksum OK ($Actual)."

  $Arguments = @()
  if ($Silent) {
    $Arguments += '/S'
    if ($AllUsers) { $Arguments += '/allusers' } else { $Arguments += '/currentuser' }
  } elseif ($AllUsers) {
    Write-Host 'Note: -AllUsers only applies with -Silent. In the wizard, choose "Anyone who uses this computer".'
  }

  Write-Host 'Starting the installer...'
  $StartArgs = @{ FilePath = $Setup; Wait = $true; PassThru = $true }
  if ($Arguments.Count) { $StartArgs.ArgumentList = $Arguments }
  $Process = Start-Process @StartArgs
  if ($Process.ExitCode -ne 0) {
    throw "The installer stopped with exit code $($Process.ExitCode)."
  }
  Write-Host 'Inkwell PDF is installed. Find it in the Start menu.'
}
finally {
  Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
}
