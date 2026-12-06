param([string]$OutputDirectory='release/desktop-dev',[switch]$TestBuild)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$destination=[IO.Path]::GetFullPath((Join-Path $root $OutputDirectory))
if(-not $destination.StartsWith((Join-Path $root 'release')+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Desktop output must stay in release/.'}
New-Item -ItemType Directory -Path $destination -Force|Out-Null
New-Item -ItemType Directory -Path (Join-Path $destination 'desktop') -Force|Out-Null
$sdk=Join-Path $root '.desktop-deps/WebView2'
foreach($name in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')){Copy-Item -LiteralPath (Join-Path $sdk $name) -Destination (Join-Path $destination $name)}
$iconSource=Join-Path $root 'public/icon-512.png'
if(-not(Test-Path -LiteralPath $iconSource)){$iconSource=Join-Path $root 'dist/tablet/icon-512.png'}
$png=[IO.File]::ReadAllBytes($iconSource);$iconPath=Join-Path $destination 'desktop/mengyan.ico';$memory=[IO.MemoryStream]::new();$writer=[IO.BinaryWriter]::new($memory);$writer.Write([UInt16]0);$writer.Write([UInt16]1);$writer.Write([UInt16]1);$writer.Write([byte]0);$writer.Write([byte]0);$writer.Write([byte]0);$writer.Write([byte]0);$writer.Write([UInt16]1);$writer.Write([UInt16]32);$writer.Write([UInt32]$png.Length);$writer.Write([UInt32]22);$writer.Write($png);$writer.Flush();[IO.File]::WriteAllBytes($iconPath,$memory.ToArray());$writer.Dispose();$memory.Dispose()
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$references=@('/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll','/reference:System.Net.Http.dll',('/reference:'+(Join-Path $sdk 'Microsoft.Web.WebView2.Core.dll')),('/reference:'+(Join-Path $sdk 'Microsoft.Web.WebView2.WinForms.dll')))
$sources=@((Join-Path $root 'desktop/Mengyan.cs'));$defines=@();$exe='梦研.exe'
if($TestBuild){$sources+=(Join-Path $root 'desktop/Diagnostics.cs');$defines=@('/define:DESKTOP_TEST');$exe='梦研-验收.exe'}
& $compiler /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ ('/win32manifest:'+(Join-Path $root 'desktop/app.manifest')) ('/win32icon:'+$iconPath) ('/out:'+(Join-Path $destination $exe)) @references @defines @sources
if($LASTEXITCODE -ne 0){throw 'Desktop compilation failed.'}
Copy-Item -LiteralPath (Join-Path $root 'desktop/service.mjs') -Destination (Join-Path $destination 'desktop/service.mjs')
Copy-Item -LiteralPath (Join-Path $root 'desktop/app.config') -Destination (Join-Path $destination ($exe+'.config'))
Write-Output $destination
