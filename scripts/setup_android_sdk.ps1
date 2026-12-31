Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression.FileSystem

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BuildToolsRoot = Join-Path $RepoRoot ".build-tools"
$JdkDir = Join-Path $BuildToolsRoot "jdk-17"
$AndroidSdkDir = Join-Path $BuildToolsRoot "android-sdk"
$CmdlineToolsParentDir = Join-Path $AndroidSdkDir "cmdline-tools"
$CmdlineToolsLatestDir = Join-Path $CmdlineToolsParentDir "latest"

$JdkUrl = "https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk"
$CmdlineToolsUrl = "https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip"
$SdkPackages = @(
    "platform-tools",
    "platforms;android-34",
    "build-tools;34.0.0"
)

function Write-Step {
    param([string]$Message)
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Invoke-NativeChecked {
    param(
        [string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$Description = $FilePath
    )
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $FilePath @Arguments
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if ($code -ne 0) {
        throw "$Description failed with exit code $code."
    }
}

function Invoke-SdkManagerWithYes {
    param(
        [string]$SdkManagerBat,
        [string[]]$Arguments,
        [string]$Description
    )
    $yesLines = 1..60 | ForEach-Object { "y" }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $yesLines | & $SdkManagerBat @Arguments
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if ($code -ne 0) {
        throw "$Description failed with exit code $code."
    }
}

if (-not (Test-Path $BuildToolsRoot)) {
    New-Item -ItemType Directory -Path $BuildToolsRoot -Force | Out-Null
}

# 1. Portable Adoptium Temurin JDK 17 (windows/x64)
$JavaExe = Join-Path $JdkDir "bin\java.exe"
$JavacExe = Join-Path $JdkDir "bin\javac.exe"

if ((Test-Path $JavaExe) -and (Test-Path $JavacExe)) {
    Write-Step "Portable JDK 17 already present at $JdkDir (skipping download)"
} else {
    Write-Step "Downloading portable Adoptium Temurin JDK 17 (windows/x64)..."
    $jdkZip = Join-Path $BuildToolsRoot "_tmp_jdk17.zip"
    $jdkTmpDir = Join-Path $BuildToolsRoot "_tmp_jdk17_extract"

    if (Test-Path $jdkZip) { Remove-Item -Path $jdkZip -Force }
    if (Test-Path $jdkTmpDir) { Remove-Item -Path $jdkTmpDir -Recurse -Force }
    if (Test-Path $JdkDir) { Remove-Item -Path $JdkDir -Recurse -Force }

    Invoke-NativeChecked -FilePath "curl.exe" -Arguments @(
        "-fL", "--retry", "3", "--retry-delay", "2", "-sS",
        "-o", $jdkZip,
        $JdkUrl
    ) -Description "Download Adoptium JDK 17"

    Write-Step "Extracting portable JDK 17..."
    [System.IO.Compression.ZipFile]::ExtractToDirectory($jdkZip, $jdkTmpDir)

    $extractedJava = Get-ChildItem -Path $jdkTmpDir -Filter "java.exe" -Recurse |
        Where-Object { $_.Directory.Name -eq "bin" } |
        Select-Object -First 1

    if (-not $extractedJava) {
        throw "Could not find bin\java.exe inside extracted JDK archive."
    }

    $extractedJdkRoot = Split-Path -Parent $extractedJava.Directory.FullName
    Move-Item -Path $extractedJdkRoot -Destination $JdkDir

    Remove-Item -Path $jdkZip -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $jdkTmpDir -Recurse -Force -ErrorAction SilentlyContinue

    if (-not ((Test-Path $JavaExe) -and (Test-Path $JavacExe))) {
        throw "JDK 17 extraction completed, but java.exe/javac.exe were not found in $JdkDir\bin."
    }
    Write-Step "Portable JDK 17 installed at $JdkDir"
}

# 2. Portable Google Android Command-line Tools
$SdkManagerBat = Join-Path $CmdlineToolsLatestDir "bin\sdkmanager.bat"

if (Test-Path $SdkManagerBat) {
    Write-Step "Android Command-line Tools already present at $CmdlineToolsLatestDir (skipping download)"
} else {
    Write-Step "Downloading official Google Android Command-line Tools..."
    $cmdlineZip = Join-Path $BuildToolsRoot "_tmp_cmdlinetools.zip"
    $cmdlineTmpDir = Join-Path $BuildToolsRoot "_tmp_cmdlinetools_extract"

    if (Test-Path $cmdlineZip) { Remove-Item -Path $cmdlineZip -Force }
    if (Test-Path $cmdlineTmpDir) { Remove-Item -Path $cmdlineTmpDir -Recurse -Force }
    if (Test-Path $CmdlineToolsLatestDir) { Remove-Item -Path $CmdlineToolsLatestDir -Recurse -Force }

    Invoke-NativeChecked -FilePath "curl.exe" -Arguments @(
        "-fL", "--retry", "3", "--retry-delay", "2", "-sS",
        "-o", $cmdlineZip,
        $CmdlineToolsUrl
    ) -Description "Download Android Command-line Tools"

    Write-Step "Extracting Android Command-line Tools into cmdline-tools\latest..."
    [System.IO.Compression.ZipFile]::ExtractToDirectory($cmdlineZip, $cmdlineTmpDir)

    $extractedSdkMgr = Get-ChildItem -Path $cmdlineTmpDir -Filter "sdkmanager.bat" -Recurse |
        Where-Object { $_.Directory.Name -eq "bin" } |
        Select-Object -First 1

    if (-not $extractedSdkMgr) {
        throw "Could not find bin\sdkmanager.bat inside extracted Command-line Tools archive."
    }

    $extractedCmdlineRoot = Split-Path -Parent $extractedSdkMgr.Directory.FullName
    if (-not (Test-Path $CmdlineToolsParentDir)) {
        New-Item -ItemType Directory -Path $CmdlineToolsParentDir -Force | Out-Null
    }
    Move-Item -Path $extractedCmdlineRoot -Destination $CmdlineToolsLatestDir

    Remove-Item -Path $cmdlineZip -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $cmdlineTmpDir -Recurse -Force -ErrorAction SilentlyContinue

    if (-not (Test-Path $SdkManagerBat)) {
        throw "Command-line Tools extraction completed, but sdkmanager.bat was not found at $SdkManagerBat."
    }
    Write-Step "Android Command-line Tools installed at $CmdlineToolsLatestDir"
}

# 3. Configure environment for sdkmanager
$env:JAVA_HOME = $JdkDir
$env:ANDROID_HOME = $AndroidSdkDir
$env:ANDROID_SDK_ROOT = $AndroidSdkDir
$env:PATH = "$JdkDir\bin;$CmdlineToolsLatestDir\bin;$env:PATH"

# 4. Accept Android SDK licenses non-interactively
Write-Step "Accepting Android SDK licenses non-interactively..."
Invoke-SdkManagerWithYes -SdkManagerBat $SdkManagerBat -Arguments @(
    "--sdk_root=$AndroidSdkDir",
    "--licenses"
) -Description "Accept Android SDK licenses"

# 5. Install required Android SDK packages (idempotent check)
$AdbExe = Join-Path $AndroidSdkDir "platform-tools\adb.exe"
$Android34Jar = Join-Path $AndroidSdkDir "platforms\android-34\android.jar"
$BuildTools34Dir = Join-Path $AndroidSdkDir "build-tools\34.0.0"
$ApksignerBat = Join-Path $BuildTools34Dir "apksigner.bat"
$ZipalignExe = Join-Path $BuildTools34Dir "zipalign.exe"
$Aapt2Exe = Join-Path $BuildTools34Dir "aapt2.exe"

$allPackagesPresent = (Test-Path $AdbExe) -and
    (Test-Path $Android34Jar) -and
    (Test-Path $ApksignerBat) -and
    (Test-Path $ZipalignExe) -and
    (Test-Path $Aapt2Exe)

if ($allPackagesPresent) {
    Write-Step "Required Android SDK packages (platform-tools, platforms;android-34, build-tools;34.0.0) already installed"
} else {
    Write-Step "Installing Android SDK packages: $($SdkPackages -join ', ')..."
    $installArgs = @("--sdk_root=$AndroidSdkDir") + $SdkPackages
    Invoke-SdkManagerWithYes -SdkManagerBat $SdkManagerBat -Arguments $installArgs -Description "Install Android SDK packages"
}

# 6. Verify installed toolchain
Write-Step "Verifying portable Android toolchain..."
foreach ($requiredFile in @($JavaExe, $JavacExe, $AdbExe, $Android34Jar, $ApksignerBat, $ZipalignExe, $Aapt2Exe)) {
    if (-not (Test-Path $requiredFile)) {
        throw "Expected toolchain file missing after setup: $requiredFile"
    }
}

Write-Host "--- java -version ---"
Invoke-NativeChecked -FilePath $JavaExe -Arguments @("-version") -Description "java -version"

Write-Host "--- javac -version ---"
Invoke-NativeChecked -FilePath $JavacExe -Arguments @("-version") -Description "javac -version"

Write-Host "--- apksigner --version ---"
Invoke-NativeChecked -FilePath $ApksignerBat -Arguments @("--version") -Description "apksigner --version"

Write-Host "--- aapt2 version ---"
Invoke-NativeChecked -FilePath $Aapt2Exe -Arguments @("version") -Description "aapt2 version"

Write-Host "--- zipalign ---"
Write-Host "zipalign located at: $ZipalignExe"

Write-Step "Portable Android SDK & JDK 17 setup complete."
