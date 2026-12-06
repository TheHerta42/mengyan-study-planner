$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $PSScriptRoot
$certDirectory = Join-Path $packageRoot 'certs'
New-Item -ItemType Directory -Path $certDirectory -Force | Out-Null
$rootPath = Join-Path $certDirectory 'mengyan-root.cer'
$keyPath = Join-Path $certDirectory 'server-key.pem'
$certificatePath = Join-Path $certDirectory 'server-cert.pem'
if ((Test-Path -LiteralPath $rootPath) -or (Test-Path -LiteralPath $keyPath)) {
    throw '证书已经存在。为保留已信任的证书，本工具不会覆盖。若地址已变化，请先备份 certs 文件夹后另行续签。'
}
$rootKey = [Security.Cryptography.RSA]::Create(3072)
$rootRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Mengyan Local Root', $rootKey, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
$rootRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $false, 0, $true))
$rootRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign, $true))
$begin = [DateTimeOffset]::UtcNow.AddDays(-1)
$rootCertificate = $rootRequest.CreateSelfSigned($begin, $begin.AddYears(3))
$serverKey = [Security.Cryptography.RSA]::Create(2048)
$serverRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Mengyan Local Server', $serverKey, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
$serverRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
$usage = [Security.Cryptography.OidCollection]::new()
[void]$usage.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
$serverRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($usage, $false))
$names = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$names.AddDnsName('localhost')
$names.AddDnsName([Environment]::MachineName)
$names.AddIPAddress([Net.IPAddress]::Parse('127.0.0.1'))
$addresses = [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object OperationalStatus -eq Up | ForEach-Object { $_.GetIPProperties().UnicastAddresses } | ForEach-Object Address | Where-Object { $_.AddressFamily -eq [Net.Sockets.AddressFamily]::InterNetwork -and -not [Net.IPAddress]::IsLoopback($_) -and -not $_.ToString().StartsWith('169.254.') } | Sort-Object -Property IPAddressToString -Unique
foreach ($address in $addresses) { $names.AddIPAddress($address) }
$serverRequest.CertificateExtensions.Add($names.Build())
$serial = [byte[]]::new(16)
[Security.Cryptography.RandomNumberGenerator]::Fill($serial)
$serverCertificate = $serverRequest.Create($rootCertificate, $begin, $begin.AddYears(1), $serial)
[IO.File]::WriteAllBytes($rootPath, $rootCertificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
[IO.File]::WriteAllText($certificatePath, $serverCertificate.ExportCertificatePem() + "`n" + $rootCertificate.ExportCertificatePem(), [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($keyPath, $serverKey.ExportPkcs8PrivateKeyPem(), [Text.UTF8Encoding]::new($false))
$addressesText = @('https://localhost:4318/pc/') + @($addresses | ForEach-Object { 'https://' + $_ + ':4318/tablet/' })
[IO.File]::WriteAllLines((Join-Path $certDirectory '访问地址.txt'), $addressesText, [Text.UTF8Encoding]::new($false))
$rootKey.Dispose(); $serverKey.Dispose(); $rootCertificate.Dispose(); $serverCertificate.Dispose()
Write-Output '已创建本机专用 HTTPS 证书，没有修改 Windows 或安卓的信任设置。'
Write-Output ('请按使用说明，在 PC 和安卓手动信任此根证书：' + $rootPath)
Write-Output '证书与私钥请留在本机。不要把 certs 文件夹分享给其他人。'
$addressesText | ForEach-Object { Write-Output $_ }
