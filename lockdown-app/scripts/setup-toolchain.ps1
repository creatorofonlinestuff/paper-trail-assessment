# Downloads a portable JDK + Maven into lockdown-app/.toolchain (no admin rights needed).

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$toolchain = Join-Path $root '.toolchain'
New-Item -ItemType Directory -Force -Path $toolchain | Out-Null

$jdkHome = Join-Path $toolchain 'jdk'
if (-not (Test-Path (Join-Path $jdkHome 'bin\java.exe'))) {
  Write-Host 'Downloading portable JDK 21 (Adoptium)…'
  $zip = Join-Path $toolchain 'jdk21.zip'
  curl.exe -L --fail --retry 3 -o $zip 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk'
  Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $toolchain 'jdk-extract') -Force
  $inner = Get-ChildItem (Join-Path $toolchain 'jdk-extract') -Directory | Select-Object -First 1
  Move-Item $inner.FullName $jdkHome
  Remove-Item $zip -Force
}

$mavenHome = Join-Path $toolchain 'maven'
if (-not (Test-Path (Join-Path $mavenHome 'bin\mvn.cmd'))) {
  Write-Host 'Downloading portable Maven 3.9.9…'
  $zip = Join-Path $toolchain 'maven.zip'
  curl.exe -L --fail --retry 3 -o $zip 'https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.zip'
  Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $toolchain 'maven-extract') -Force
  $inner = Get-ChildItem (Join-Path $toolchain 'maven-extract') -Directory | Select-Object -First 1
  Move-Item $inner.FullName $mavenHome
  Remove-Item $zip -Force
}

Write-Host "JDK:   $jdkHome"
Write-Host "Maven: $mavenHome"
