# Build the WebView client using an installed Android SDK and JDK 17.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-zA-Z0-9.-]+$')][string]$TableHost,
    [string]$SdkRoot=$env:ANDROID_HOME,
    [string]$BuildTools='35.0.1'
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (!$SdkRoot -or !$env:JAVA_HOME -or [Uri]::CheckHostName($TableHost) -eq 'Unknown') {
    throw 'Provide a valid HTTPS host, SDK root and JAVA_HOME.'
}
$jdk=Join-Path $env:JAVA_HOME 'bin'
$bt=Join-Path $SdkRoot "build-tools/$BuildTools"
$androidJar=Join-Path $SdkRoot 'platforms/android-35/android.jar'
$utf8=[Text.UTF8Encoding]::new($false)
$target=Join-Path $PSScriptRoot 'out'
$work=Join-Path $target ([Guid]::NewGuid().ToString('N'))
$classes=Join-Path $work 'classes'
$dex=Join-Path $work 'dex'
$archive=Join-Path $target 'fish-riichi.apk'
function Invoke-RiichiBuildTool([string]$Tool,[string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Build failed at $Tool (exit $LASTEXITCODE)" }
}
foreach($dir in @($classes,$dex)){[void][IO.Directory]::CreateDirectory($dir)}
[IO.File]::WriteAllText("$work/AndroidManifest.xml",[IO.File]::ReadAllText("$PSScriptRoot/AndroidManifest.xml.in").Replace('@TABLE_HOST@',$TableHost),$utf8)
[IO.File]::WriteAllText("$work/Site.java",('package io.github.snorlax143.fishriichi; final class Site { static final String HOST = "' + $TableHost + '"; }'),$utf8)
Invoke-RiichiBuildTool "$bt/aapt2.exe" @('compile','--dir',"$PSScriptRoot/res",'-o',"$work/res.zip")
Invoke-RiichiBuildTool "$bt/aapt2.exe" @('link','-I',$androidJar,'--manifest',"$work/AndroidManifest.xml",'-o',"$work/table.apk","$work/res.zip")
Invoke-RiichiBuildTool "$jdk/javac.exe" @('-encoding','UTF-8','--release','8','-classpath',$androidJar,'-d',$classes,"$PSScriptRoot/TableActivity.java","$work/Site.java")
Invoke-RiichiBuildTool "$jdk/jar.exe" @('cf',"$work/classes.jar",'-C',$classes,'.')
Invoke-RiichiBuildTool "$jdk/java.exe" @('-cp',"$bt/lib/d8.jar",'com.android.tools.r8.D8','--min-api','26','--lib',$androidJar,'--output',$dex,"$work/classes.jar")
Invoke-RiichiBuildTool "$jdk/jar.exe" @('uf',"$work/table.apk",'-C',$dex,'classes.dex')
Invoke-RiichiBuildTool "$bt/zipalign.exe" @('-f','4',"$work/table.apk","$work/ready.apk")

# A stable, per-user update key. No keystore or password in the repository.
Add-Type -AssemblyName System.Security
$private=Join-Path $env:LOCALAPPDATA 'FishRiichi/signing'
if(!(Test-Path -LiteralPath $private)) {
    [void][IO.Directory]::CreateDirectory($private)
    $who=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    Invoke-RiichiBuildTool "$env:WINDIR/System32/icacls.exe" @($private,'/inheritance:r','/grant:r',("*"+$who+':(OI)(CI)F'),'/Q')
}
$key=Join-Path $private 'table.p12'
$pass=Join-Path $private 'pin.dpapi'
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
$new=!(Test-Path -LiteralPath $key)
if ($new -and !(Test-Path -LiteralPath $pass)) {
    $bytes=[byte[]]::new(32)
    $random=[Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $random.Dispose()
    [IO.File]::WriteAllBytes($pass,[Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope))
}
try {
    $env:RIICHI_SIGNING_PIN=[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($pass),$null,$scope))
    if ($new) {
        Invoke-RiichiBuildTool "$jdk/keytool.exe" @('-genkeypair','-keystore',$key,'-storetype','PKCS12','-storepass:env','RIICHI_SIGNING_PIN','-alias','table','-keyalg','RSA','-keysize','3072','-validity','10950','-dname','CN=Fish Riichi')
    }
    Invoke-RiichiBuildTool "$jdk/java.exe" @('-jar',"$bt/lib/apksigner.jar",'sign','--ks',$key,'--ks-key-alias','table','--ks-pass','env:RIICHI_SIGNING_PIN','--out',"$work/signed.apk","$work/ready.apk")
} finally {
    Remove-Item -LiteralPath Env:RIICHI_SIGNING_PIN -ErrorAction SilentlyContinue
}
Invoke-RiichiBuildTool "$jdk/java.exe" @('-jar',"$bt/lib/apksigner.jar",'verify','--verbose',"$work/signed.apk")
Copy-Item -LiteralPath "$work/signed.apk" -Destination $archive -Force
Write-Output $archive
