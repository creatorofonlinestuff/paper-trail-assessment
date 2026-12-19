# Runs the PaperTrail Lockdown test suites: Java (JUnit via Maven) and web vault (node --test).

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$toolchain = Join-Path $root '.toolchain'

$jdk = if ($env:JAVA_HOME) { $env:JAVA_HOME } elseif (Test-Path (Join-Path $toolchain 'jdk')) { Join-Path $toolchain 'jdk' } else { $null }
$mvn = if (Get-Command mvn -ErrorAction SilentlyContinue) { 'mvn' } elseif (Test-Path (Join-Path $toolchain 'maven\bin\mvn.cmd')) { Join-Path $toolchain 'maven\bin\mvn.cmd' } else { $null }

if (-not $jdk) { throw 'No JDK found. Run lockdown-app/scripts/setup-toolchain.ps1 first.' }
if (-not $mvn) { throw 'No Maven found. Run lockdown-app/scripts/setup-toolchain.ps1 first.' }

$env:JAVA_HOME = $jdk
$env:Path = (Join-Path $jdk 'bin') + ';' + $env:Path

Write-Host '== Web vault tests =='
node --test (Join-Path $root 'web\vault.test.mjs')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host '== Java lockdown tests =='
& $mvn -q -f (Join-Path $root 'pom.xml') test
exit $LASTEXITCODE
