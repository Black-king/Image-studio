$ErrorActionPreference = "Stop"

$mobileDir = $PSScriptRoot
$androidDir = Join-Path $mobileDir "android"
$repoRoot = Split-Path -Parent $mobileDir

& (Join-Path $mobileDir "sync-android-assets.ps1")

$fallbackJavaHome = "D:\tool\env\jdk17"
$fallbackGradleHome = "D:\tool\env\gradle-8.7"
$fallbackAndroidHome = Join-Path $repoRoot ".toolchain\android-sdk"

if (-not $env:JAVA_HOME -and (Test-Path $fallbackJavaHome)) {
  $env:JAVA_HOME = $fallbackJavaHome
}
if (-not $env:GRADLE_HOME -and (Test-Path $fallbackGradleHome)) {
  $env:GRADLE_HOME = $fallbackGradleHome
}
if (-not $env:ANDROID_HOME -and (Test-Path $fallbackAndroidHome)) {
  $env:ANDROID_HOME = $fallbackAndroidHome
  $env:ANDROID_SDK_ROOT = $fallbackAndroidHome
}
if ($env:JAVA_HOME) {
  $env:Path = "$env:JAVA_HOME\bin;$env:Path"
}
if ($env:GRADLE_HOME) {
  $env:Path = "$env:GRADLE_HOME\bin;$env:Path"
}
if ($env:ANDROID_HOME) {
  $env:Path = "$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
}
$env:SKIP_JDK_VERSION_CHECK = "1"

$java = Get-Command java -ErrorAction SilentlyContinue
if (-not $java) {
  throw "java was not found. Install JDK 17 and make sure JAVA_HOME or java in PATH is set."
}

Push-Location $androidDir
try {
  if (Test-Path ".\gradlew.bat") {
    .\gradlew.bat assembleDebug
  } else {
    $gradle = Get-Command gradle -ErrorAction SilentlyContinue
    if (-not $gradle) {
      throw "gradle was not found. Install Gradle 8.x, or open mobile/android in Android Studio and run Build APK(s)."
    }
    gradle assembleDebug
  }
} finally {
  Pop-Location
}

Write-Host "APK output: $androidDir\app\build\outputs\apk\debug\app-debug.apk"
