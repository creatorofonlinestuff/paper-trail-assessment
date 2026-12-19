# Builds and starts PaperTrail Lockdown in kiosk mode with the sample paper.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$toolchain = Join-Path $root '.toolchain'

$jdk = if ($env:JAVA_HOME) { $env:JAVA_HOME } elseif (Test-Path (Join-Path $toolchain 'jdk')) { Join-Path $toolchain 'jdk' } else { $null }
$mvn = if (Get-Command mvn -ErrorAction SilentlyContinue) { 'mvn' } elseif (Test-Path (Join-Path $toolchain 'maven\bin\mvn.cmd')) { Join-Path $toolchain 'maven\bin\mvn.cmd' } else { $null }
if (-not $jdk) { throw 'No JDK found. Run lockdown-app/scripts/setup-toolchain.ps1 first.' }
if (-not $mvn) { throw 'No Maven found. Run lockdown-app/scripts/setup-toolchain.ps1 first.' }

$env:JAVA_HOME = $jdk
$env:Path = (Join-Path $jdk 'bin') + ';' + $env:Path

& $mvn -q -f (Join-Path $root 'pom.xml') package -DskipTests
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& (Join-Path $jdk 'bin\java.exe') -jar (Join-Path $root 'target\papertrail-lockdown.jar') `
  --exam (Join-Path $root 'exam-sample.json') `
  --web (Join-Path $root 'web') `
  @args
