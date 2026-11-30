$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$toolchain = Join-Path $root ".toolchain"
$downloads = Join-Path $toolchain "downloads"
$javaDir = Join-Path $toolchain "java"
$gradleDir = Join-Path $toolchain "gradle"
$androidSdk = Join-Path $toolchain "android-sdk"

$jdkZip = Join-Path $downloads "temurin-jdk17.zip"
$gradleZip = Join-Path $downloads "gradle-8.7-bin.zip"
$cmdlineZip = Join-Path $downloads "android-commandlinetools.zip"

$downloadMap = @(
  @{
    Path = $jdkZip
    Url = "https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse"
  },
  @{
    Path = $gradleZip
    Url = "https://services.gradle.org/distributions/gradle-8.7-bin.zip"
  },
  @{
    Path = $cmdlineZip
    Url = "https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip"
  }
)

function Ensure-Directory($path) {
  New-Item -ItemType Directory -Force $path | Out-Null
}

function Add-UserPath($pathToAdd) {
  $current = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = @()
  if ($current) {
    $parts = $current -split ";" | Where-Object { $_ -and $_.Trim() }
  }
  if ($parts -notcontains $pathToAdd) {
    $next = (@($parts) + $pathToAdd) -join ";"
    [Environment]::SetEnvironmentVariable("Path", $next, "User")
  }
  if (($env:Path -split ";") -notcontains $pathToAdd) {
    $env:Path = "$env:Path;$pathToAdd"
  }
}

function Download-IfMissing($item) {
  if (Test-Path $item.Path) {
    Write-Host "Found $($item.Path)"
    return
  }
  Write-Host "Downloading $($item.Url)"
  $ProgressPreference = "SilentlyContinue"
  Invoke-WebRequest -Uri $item.Url -OutFile $item.Path
}

function Expand-Fresh($zip, $destination) {
  if (Test-Path $destination) {
    Remove-Item -LiteralPath $destination -Recurse -Force
  }
  Ensure-Directory $destination
  Expand-Archive -LiteralPath $zip -DestinationPath $destination -Force
}

Ensure-Directory $downloads
Ensure-Directory $javaDir
Ensure-Directory $gradleDir
Ensure-Directory $androidSdk

foreach ($item in $downloadMap) {
  Download-IfMissing $item
}

Write-Host "Extracting JDK"
Expand-Fresh $jdkZip $javaDir
$jdkHome = Get-ChildItem $javaDir -Directory | Select-Object -First 1 -ExpandProperty FullName
if (-not $jdkHome) {
  throw "Could not find extracted JDK directory."
}

Write-Host "Extracting Gradle"
Expand-Fresh $gradleZip $gradleDir
$gradleHome = Get-ChildItem $gradleDir -Directory | Where-Object { $_.Name -like "gradle-*" } | Select-Object -First 1 -ExpandProperty FullName
if (-not $gradleHome) {
  throw "Could not find extracted Gradle directory."
}

Write-Host "Extracting Android command-line tools"
$cmdlineRoot = Join-Path $androidSdk "cmdline-tools"
$cmdlineLatest = Join-Path $cmdlineRoot "latest"
if (Test-Path $cmdlineLatest) {
  Remove-Item -LiteralPath $cmdlineLatest -Recurse -Force
}
Ensure-Directory $cmdlineRoot
$cmdlineTemp = Join-Path $toolchain "cmdline-tools-temp"
Expand-Fresh $cmdlineZip $cmdlineTemp
$extractedCmdline = Join-Path $cmdlineTemp "cmdline-tools"
if (-not (Test-Path $extractedCmdline)) {
  throw "Could not find extracted Android cmdline-tools directory."
}
Move-Item -LiteralPath $extractedCmdline -Destination $cmdlineLatest
Remove-Item -LiteralPath $cmdlineTemp -Recurse -Force

[Environment]::SetEnvironmentVariable("JAVA_HOME", $jdkHome, "User")
[Environment]::SetEnvironmentVariable("GRADLE_HOME", $gradleHome, "User")
[Environment]::SetEnvironmentVariable("ANDROID_HOME", $androidSdk, "User")
[Environment]::SetEnvironmentVariable("ANDROID_SDK_ROOT", $androidSdk, "User")

$env:JAVA_HOME = $jdkHome
$env:GRADLE_HOME = $gradleHome
$env:ANDROID_HOME = $androidSdk
$env:ANDROID_SDK_ROOT = $androidSdk

Add-UserPath (Join-Path $jdkHome "bin")
Add-UserPath (Join-Path $gradleHome "bin")
Add-UserPath (Join-Path $androidSdk "cmdline-tools\latest\bin")
Add-UserPath (Join-Path $androidSdk "platform-tools")

$sdkManager = Join-Path $androidSdk "cmdline-tools\latest\bin\sdkmanager.bat"
if (-not (Test-Path $sdkManager)) {
  throw "sdkmanager.bat was not found."
}

Write-Host "Accepting Android SDK licenses"
$yes = "y`n" * 80
$yes | & $sdkManager --licenses --sdk_root=$androidSdk

Write-Host "Installing Android SDK packages"
& $sdkManager --sdk_root=$androidSdk "platform-tools" "platforms;android-35" "build-tools;35.0.0"

Write-Host "Toolchain installed."
Write-Host "JAVA_HOME=$jdkHome"
Write-Host "GRADLE_HOME=$gradleHome"
Write-Host "ANDROID_HOME=$androidSdk"
Write-Host "Open a new terminal to inherit the user PATH permanently."
