param(
    [string]$PreloadRwm = "",
    [string]$Version = "1.5",
    [switch]$IncludeDefaultClassics
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression.FileSystem

$RepoRoot = Split-Path -Parent $PSScriptRoot
$BuildToolsRoot = Join-Path $RepoRoot ".build-tools"
$JdkDir = Join-Path $BuildToolsRoot "jdk-17"
$AndroidSdkDir = Join-Path $BuildToolsRoot "android-sdk"
$BuildTools34Dir = Join-Path $AndroidSdkDir "build-tools\34.0.0"

$JavaExe = Join-Path $JdkDir "bin\java.exe"
$KeytoolExe = Join-Path $JdkDir "bin\keytool.exe"
$ApksignerBat = Join-Path $BuildTools34Dir "apksigner.bat"
$ZipalignExe = Join-Path $BuildTools34Dir "zipalign.exe"
$Aapt2Exe = Join-Path $BuildTools34Dir "aapt2.exe"

$AppDir = Join-Path $RepoRoot "app"
$AndroidProjectDir = Join-Path $AppDir "android"
$LocalPropertiesPath = Join-Path $AndroidProjectDir "local.properties"
$DeliverablesDir = Join-Path $RepoRoot "deliverables"

# Unicode-safe Chinese strings (compatible with both Windows PowerShell 5.1 and PowerShell 7)
$ExpectedAppLabel = "$([char]0x4F34)$([char]0x8BFB)"
$ReleasePath = Join-Path $DeliverablesDir "$ExpectedAppLabel-v$Version.apk"
# Stage under an ASCII file name until every check succeeds.
$OutputApkPath = Join-Path $BuildToolsRoot "_verified_release.apk"
$DefaultRwmPath = Join-Path $RepoRoot "books\tao-te-ching\tao-te-ching.rwm"
$SecondaryClassicSpecs = @(
    @{ Name = "xiaoyaoyou.rwm"; Canonical = (Join-Path $RepoRoot "books\xiaoyaoyou\xiaoyaoyou.rwm") },
    @{ Name = "renjian-cihua.rwm"; Canonical = (Join-Path $RepoRoot "books\renjian-cihua\renjian-cihua.rwm") }
)
$CanonicalRwmPath = if ($PreloadRwm) {
    if ([System.IO.Path]::IsPathRooted($PreloadRwm)) { $PreloadRwm } else { Join-Path $RepoRoot $PreloadRwm }
} else {
    $DefaultRwmPath
}
$PreloadedDir = Join-Path $AppDir "public\preloaded"
$PreloadedRwmPath = Join-Path $PreloadedDir "tao-te-ching.rwm"
$ApkPreloadedEntryPath = "assets/public/preloaded/tao-te-ching.rwm"
$PreloadedBackupDir = Join-Path $BuildToolsRoot "_preloaded_backup"

$KeystorePath = Join-Path $BuildToolsRoot "readwithme-release.keystore"
$KeyAlias = if ($env:RWM_KEY_ALIAS) { $env:RWM_KEY_ALIAS } else { "readwithme" }
$StorePass = if ($env:RWM_KEYSTORE_PASS) { $env:RWM_KEYSTORE_PASS } else { "readwithme-local-release" }
$KeyPass = if ($env:RWM_KEY_PASS) { $env:RWM_KEY_PASS } else { $StorePass }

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

function Invoke-CaptureUtf8 {
    param(
        [string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$Description = $FilePath
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $quotedArgs = $Arguments | ForEach-Object {
        if ($_ -match '[\s"]') {
            '"' + ($_ -replace '"', '\"') + '"'
        } else {
            $_
        }
    }
    $psi.Arguments = $quotedArgs -join " "
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()
    $stderrTask = $proc.StandardError.ReadToEndAsync()
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $stderrTask.GetAwaiter().GetResult()
    $proc.WaitForExit()

    if ($proc.ExitCode -ne 0) {
        throw "$Description failed with exit code $($proc.ExitCode).`nSTDOUT:`n$stdout`nSTDERR:`n$stderr"
    }
    return [PSCustomObject]@{
        StdOut   = $stdout
        StdErr   = $stderr
        ExitCode = $proc.ExitCode
    }
}

function Get-Sha256HexFromStream {
    param([System.IO.Stream]$Stream)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hashBytes = $sha.ComputeHash($Stream)
        return ([System.BitConverter]::ToString($hashBytes) -replace "-", "").ToUpperInvariant()
    } finally {
        $sha.Dispose()
    }
}

# 1. Validate portable toolchain
foreach ($tool in @($JavaExe, $KeytoolExe, $ApksignerBat, $ZipalignExe, $Aapt2Exe)) {
    if (-not (Test-Path $tool)) {
        throw "Portable Android toolchain incomplete (missing $tool). Run 'powershell -ExecutionPolicy Bypass -File scripts/setup_android_sdk.ps1' first."
    }
}

$originalEnv = @{}
foreach ($name in @("JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "PATH")) {
    $originalEnv[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
}
$restorePreloadedOnExit = $false
try {
$env:JAVA_HOME = $JdkDir
$env:ANDROID_HOME = $AndroidSdkDir
$env:ANDROID_SDK_ROOT = $AndroidSdkDir
$env:PATH = "$JdkDir\bin;$AndroidSdkDir\platform-tools;$BuildTools34Dir;$env:PATH"

# 2. Ensure preloaded .rwm assets match expected build mode
Write-Step "Verifying canonical preloaded .rwm asset(s)..."
if (-not (Test-Path $CanonicalRwmPath)) {
    throw "Canonical deliverable .rwm missing: $CanonicalRwmPath"
}
if (-not (Test-Path $PreloadedDir)) {
    New-Item -ItemType Directory -Path $PreloadedDir -Force | Out-Null
}
if ($PreloadRwm) {
    if (Test-Path $PreloadedBackupDir) { Remove-Item -Path $PreloadedBackupDir -Recurse -Force }
    New-Item -ItemType Directory -Path $PreloadedBackupDir -Force | Out-Null
    Get-ChildItem -Path $PreloadedDir -Filter "*.rwm" -File -ErrorAction SilentlyContinue | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $PreloadedBackupDir $_.Name) -Force
    }
    $restorePreloadedOnExit = $true
}

$expectedPreloadedEntries = @()
$canonicalHash = (Get-FileHash -Algorithm SHA256 -Path $CanonicalRwmPath).Hash.ToUpperInvariant()
$needsCopy = $true
if (Test-Path $PreloadedRwmPath) {
    $preloadedHash = (Get-FileHash -Algorithm SHA256 -Path $PreloadedRwmPath).Hash.ToUpperInvariant()
    if ($preloadedHash -eq $canonicalHash) {
        $needsCopy = $false
    }
}
if ($needsCopy) {
    Copy-Item -Path $CanonicalRwmPath -Destination $PreloadedRwmPath -Force
    Write-Host "Updated $PreloadedRwmPath from canonical deliverable ($canonicalHash)"
} else {
    Write-Host "Preloaded primary .rwm matches canonical deliverable (SHA-256: $canonicalHash)"
}
$expectedPreloadedEntries += @{
    ApkEntry = $ApkPreloadedEntryPath
    Canonical = $CanonicalRwmPath
    Hash = $canonicalHash
    Size = (Get-Item -Path $CanonicalRwmPath).Length
}

$bundleSecondaryClassics = (-not $PreloadRwm) -or $IncludeDefaultClassics.IsPresent
foreach ($sec in $SecondaryClassicSpecs) {
    $destPath = Join-Path $PreloadedDir $sec.Name
    if ($bundleSecondaryClassics) {
        if (-not (Test-Path $sec.Canonical)) {
            throw "Canonical secondary classic missing: $($sec.Canonical)"
        }
        $secHash = (Get-FileHash -Algorithm SHA256 -Path $sec.Canonical).Hash.ToUpperInvariant()
        $secNeedsCopy = $true
        if (Test-Path $destPath) {
            if ((Get-FileHash -Algorithm SHA256 -Path $destPath).Hash.ToUpperInvariant() -eq $secHash) {
                $secNeedsCopy = $false
            }
        }
        if ($secNeedsCopy) {
            Copy-Item -Path $sec.Canonical -Destination $destPath -Force
            Write-Host "Updated $destPath ($secHash)"
        }
        $expectedPreloadedEntries += @{
            ApkEntry = "assets/public/preloaded/$($sec.Name)"
            Canonical = $sec.Canonical
            Hash = $secHash
            Size = (Get-Item -Path $sec.Canonical).Length
        }
    } elseif (Test-Path $destPath) {
        Remove-Item -LiteralPath $destPath -Force
        Write-Host "Excluded secondary classic $($sec.Name) for single-book -PreloadRwm build"
    }
}

# 3. Write app/android/local.properties (gitignored)
Write-Step "Writing app/android/local.properties..."
$escapedSdkDir = $AndroidSdkDir.Replace("\", "/")
$localPropsContent = "# Auto-generated by scripts/build_apk.ps1`nsdk.dir=$escapedSdkDir`n"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($LocalPropertiesPath, $localPropsContent, $utf8NoBom)

# 4. Build web app and sync Capacitor Android assets
Push-Location $AppDir
try {
    Write-Step "Building web bundle (npm run build in app/)..."
    Invoke-NativeChecked -FilePath "npm.cmd" -Arguments @("run", "build") -Description "npm run build"

    Write-Step "Syncing Capacitor Android project (npx cap sync android in app/)..."
    Invoke-NativeChecked -FilePath "npx.cmd" -Arguments @("cap", "sync", "android") -Description "npx cap sync android"
} finally {
    Pop-Location
}

# 5. Generate local release keystore if absent
if (Test-Path $KeystorePath) {
    Write-Step "Using existing local release keystore at $KeystorePath"
} else {
    Write-Step "Generating local release keystore at $KeystorePath..."
    Invoke-NativeChecked -FilePath $KeytoolExe -Arguments @(
        "-genkeypair", "-v",
        "-keystore", $KeystorePath,
        "-storetype", "PKCS12",
        "-alias", $KeyAlias,
        "-keyalg", "RSA",
        "-keysize", "2048",
        "-validity", "10000",
        "-storepass", $StorePass,
        "-keypass", $KeyPass,
        "-dname", "CN=ReadWithMe, OU=LocalRelease, O=ReadWithMe, L=Local, ST=Local, C=CN"
    ) -Description "keytool generate release keystore"
}

# 6. Compile release APK via Gradle
Write-Step "Running Gradle assembleRelease..."
Push-Location $AndroidProjectDir
try {
    Invoke-NativeChecked -FilePath (Join-Path $AndroidProjectDir "gradlew.bat") -Arguments @(
        "assembleRelease",
        "--no-daemon"
    ) -Description "gradlew assembleRelease"
} finally {
    Pop-Location
}

$releaseApkDir = Join-Path $AndroidProjectDir "app\build\outputs\apk\release"
$unsignedApkPath = Join-Path $releaseApkDir "app-release-unsigned.apk"
if (-not (Test-Path $unsignedApkPath)) {
    $fallbackApk = Join-Path $releaseApkDir "app-release.apk"
    if (Test-Path $fallbackApk) {
        $unsignedApkPath = $fallbackApk
    } else {
        throw "Could not find compiled release APK in $releaseApkDir"
    }
}

# 7. Align and sign release APK (V1 + V2 + V3 for HarmonyOS 4 / Android 10+ compatibility)
if (-not (Test-Path $DeliverablesDir)) {
    New-Item -ItemType Directory -Path $DeliverablesDir -Force | Out-Null
}
$alignedApkPath = Join-Path $BuildToolsRoot "_tmp_aligned_release.apk"
$idsigPath = "$OutputApkPath.idsig"
if (Test-Path $alignedApkPath) { Remove-Item -Path $alignedApkPath -Force }
if (Test-Path $OutputApkPath) { Remove-Item -Path $OutputApkPath -Force }
if (Test-Path $idsigPath) { Remove-Item -Path $idsigPath -Force }

Write-Step "Aligning APK with zipalign -f -p 4..."
Invoke-NativeChecked -FilePath $ZipalignExe -Arguments @(
    "-f", "-p", "4",
    $unsignedApkPath,
    $alignedApkPath
) -Description "zipalign"

Write-Step "Signing APK with apksigner (V1 + V2 + V3)..."
Invoke-NativeChecked -FilePath $ApksignerBat -Arguments @(
    "sign",
    "--ks", $KeystorePath,
    "--ks-key-alias", $KeyAlias,
    "--ks-pass", "pass:$StorePass",
    "--key-pass", "pass:$KeyPass",
    "--v1-signing-enabled", "true",
    "--v2-signing-enabled", "true",
    "--v3-signing-enabled", "true",
    "--v4-signing-enabled", "false",
    "--out", $OutputApkPath,
    $alignedApkPath
) -Description "apksigner sign"

Remove-Item -Path $alignedApkPath -Force -ErrorAction SilentlyContinue
if (Test-Path $idsigPath) { Remove-Item -Path $idsigPath -Force -ErrorAction SilentlyContinue }

# 8. End-to-end APK verification
Write-Step "Verifying signed APK integrity..."

if (-not (Test-Path $OutputApkPath)) {
    throw "Signed APK missing at $OutputApkPath"
}
$apkInfo = Get-Item -Path $OutputApkPath
$minSizeBytes = 2 * 1024 * 1024
if ($apkInfo.Length -le $minSizeBytes) {
    throw "Signed APK size ($($apkInfo.Length) bytes) is unexpectedly small (expected > 2 MB)."
}
Write-Host ("APK file size: {0:N0} bytes ({1:N2} MB)" -f $apkInfo.Length, ($apkInfo.Length / 1MB))

Invoke-NativeChecked -FilePath $ZipalignExe -Arguments @("-c", "-p", "4", $OutputApkPath) -Description "zipalign verify"
Write-Step "Running apksigner verify --verbose..."
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $verifyLines = & $ApksignerBat "verify" "--verbose" $OutputApkPath 2>&1
    $verifyCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $prevPref
}
$verifyOut = ($verifyLines | ForEach-Object { $_.ToString() }) -join "`n"
Write-Host $verifyOut.TrimEnd()
if ($verifyCode -ne 0) {
    throw "apksigner verify failed with exit code $verifyCode."
}

if ($verifyOut -notmatch "Verified using v2 scheme \(APK Signature Scheme v2\): true") {
    throw "APK failed V2 signature scheme verification."
}
if ($verifyOut -notmatch "Verified using v3 scheme \(APK Signature Scheme v3\): true") {
    throw "APK failed V3 signature scheme verification."
}

Write-Step "Running aapt2 dump badging..."
$badgingRes = Invoke-CaptureUtf8 -FilePath $Aapt2Exe -Arguments @(
    "dump", "badging", $OutputApkPath
) -Description "aapt2 dump badging"
$badgingOut = $badgingRes.StdOut

$packageLine = ($badgingOut -split "`r?`n" | Where-Object { $_ -like "package:*" } | Select-Object -First 1)
$labelLine = ($badgingOut -split "`r?`n" | Where-Object { $_ -like "application-label:*" } | Select-Object -First 1)
Write-Host $packageLine
Write-Host $labelLine

if ($badgingOut -notmatch "package:\s+name='com\.readwithme\.app'") {
    throw "APK badging check failed: expected package: name='com.readwithme.app'."
}
if ($badgingOut -notmatch ("application-label:'" + [regex]::Escape($ExpectedAppLabel) + "'")) {
    throw "APK badging check failed: expected application-label:'$ExpectedAppLabel'."
}

Write-Step "Verifying bundled preloaded .rwm asset(s) inside APK match canonical deliverables byte-for-byte..."
$zip = [System.IO.Compression.ZipFile]::OpenRead($OutputApkPath)
try {
    foreach ($spec in $expectedPreloadedEntries) {
        $entry = $zip.GetEntry($spec.ApkEntry)
        if (-not $entry) {
            throw "APK is missing bundled preloaded entry: $($spec.ApkEntry)"
        }
        $entryStream = $entry.Open()
        try {
            $entryHash = Get-Sha256HexFromStream -Stream $entryStream
        } finally {
            $entryStream.Dispose()
        }
        $entrySize = $entry.Length
        if (($entrySize -ne $spec.Size) -or ($entryHash -ne $spec.Hash)) {
            throw "Preloaded .rwm mismatch for $($spec.ApkEntry)! APK ($entrySize bytes, $entryHash) != canonical ($($spec.Size) bytes, $($spec.Hash))."
        }
        Write-Host "Bundled $($spec.ApkEntry) verified byte-identical ($entrySize bytes, SHA-256: $entryHash)"
    }
    if (-not $bundleSecondaryClassics) {
        foreach ($sec in $SecondaryClassicSpecs) {
            $unexpectedEntry = "assets/public/preloaded/$($sec.Name)"
            if ($zip.GetEntry($unexpectedEntry)) {
                throw "Custom single-book APK unexpectedly contains $unexpectedEntry"
            }
        }
    }
} finally {
    $zip.Dispose()
}

Copy-Item -LiteralPath $OutputApkPath -Destination $ReleasePath -Force
if ((Get-FileHash -LiteralPath $OutputApkPath).Hash -ne (Get-FileHash -LiteralPath $ReleasePath).Hash) {
    throw "Delivered APK differs from the verified build."
}
Write-Step "SUCCESS! Signed release APK ready at: $ReleasePath"
} finally {
    if ($restorePreloadedOnExit -and (Test-Path $PreloadedBackupDir)) {
        Get-ChildItem -Path $PreloadedDir -Filter "*.rwm" -File -ErrorAction SilentlyContinue | Remove-Item -Force
        Get-ChildItem -Path $PreloadedBackupDir -Filter "*.rwm" -File -ErrorAction SilentlyContinue | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $PreloadedDir $_.Name) -Force
        }
        Remove-Item -Path $PreloadedBackupDir -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "Restored app/public/preloaded/ to original OSS classics cleanly."
    }
    foreach ($name in $originalEnv.Keys) {
        [Environment]::SetEnvironmentVariable($name, $originalEnv[$name], "Process")
    }
}
