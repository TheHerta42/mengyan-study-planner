#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $PSScriptRoot
$profileDir = Join-Path $packageRoot 'profile'
$noOpen = $false
for ($index = 0; $index -lt $args.Count; $index++) {
    switch ($args[$index]) {
        '--profile' {
            $index++
            if ($index -ge $args.Count -or -not [IO.Path]::IsPathRooted($args[$index])) {
                throw '--profile requires an absolute directory.'
            }
            $profileDir = $args[$index]
        }
        '--no-open' { $noOpen = $true }
        default { throw ('Unknown launcher argument: ' + $args[$index]) }
    }
}
$profileDir = [IO.Path]::GetFullPath($profileDir).TrimEnd([IO.Path]::DirectorySeparatorChar)
if ($profileDir -eq [IO.Path]::GetPathRoot($profileDir).TrimEnd([IO.Path]::DirectorySeparatorChar)) {
    throw 'Choose a dedicated profile directory.'
}
$null = [IO.Directory]::CreateDirectory($profileDir)
$recordFile = Join-Path $profileDir 'instance.json'
$addressFile = Join-Path $profileDir 'address.json'
$resultFile = Join-Path $profileDir 'last-launch.json'
$utf8 = [Text.UTF8Encoding]::new($false)
$hash = [Security.Cryptography.SHA256]::Create()
$profileKey = [Convert]::ToBase64String($hash.ComputeHash($utf8.GetBytes($profileDir.ToUpperInvariant()))).Replace('/','_').Replace('+','-')
$hash.Dispose()
$gate = [Threading.Mutex]::new($false, 'Local\MengyanStudyStartup-' + $profileKey)
$locked = $false
$active = $null
$child = $null
$bootstrapId = [Guid]::NewGuid().ToString('N')
$launchedAt = [DateTime]::UtcNow.ToString('o')
$runtimeRequest = $null
$runtimeAttempt = $null
$stderrReader = $null
$launchStage = 'resolve-package'
$nativeExit = $null

function Enter-StartupGate {
    try { return $gate.WaitOne(17000) }
    catch [Threading.AbandonedMutexException] { return $true }
}

function Read-JsonFile([string]$file) {
    if (-not [IO.File]::Exists($file)) { return $null }
    return ([IO.File]::ReadAllText($file, $utf8) | ConvertFrom-Json)
}

function Write-JsonFile([string]$file, $data) {
    $temporary = $file + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    $previous = $temporary + '.previous'
    [IO.File]::WriteAllText($temporary, ($data | ConvertTo-Json -Depth 8 -Compress), $utf8)
    try {
        if ([IO.File]::Exists($file)) { [IO.File]::Replace($temporary, $file, $previous) }
        else { [IO.File]::Move($temporary, $file) }
    } finally {
        [IO.File]::Delete($temporary)
        [IO.File]::Delete($previous)
    }
}

function Get-FileDigest([string]$file) {
    $stream = [IO.File]::OpenRead($file)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()) }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

function Read-Health([string]$origin) {
    $request = [Net.HttpWebRequest]::Create($origin + '/api/v1/health')
    $request.AllowAutoRedirect = $false
    $request.Proxy = $null
    $request.Timeout = 700
    $request.ReadWriteTimeout = 700
    try {
        $response = $request.GetResponse()
        try {
            if ($response.ContentLength -lt 1 -or $response.ContentLength -gt 16384) { return $null }
            $reader = [IO.StreamReader]::new($response.GetResponseStream(), $utf8)
            try { return ($reader.ReadToEnd() | ConvertFrom-Json) }
            finally { $reader.Dispose() }
        } finally { $response.Dispose() }
    } catch { return $null }
}

function Has-LiveProcess($number, [string]$started) {
    if ($number -isnot [int] -or $number -le 0) { return $false }
    try {
        $process = [Diagnostics.Process]::GetProcessById($number)
        try { return (-not $process.HasExited -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $started) }
        finally { $process.Dispose() }
    } catch { return $false }
}

function Matches-Instance($health, $record) {
    return ($health -and $health.edition -eq 'study' -and $health.buildId -eq $record.buildId -and
        $health.instanceId -eq $record.instanceId -and $health.serverId -eq $record.serverId -and
        $health.features.desktopShutdown -eq 1)
}

function Open-StudyPage([string]$origin) {
    if (-not $noOpen) {
        $null = Start-Process -FilePath ($origin + '/pc/')
    }
}

function Invoke-RuntimeGuard([string]$operation, $fields = @{}) {
    $request = $runtimeRequest.Clone()
    $request.operation = $operation
    foreach ($key in $fields.Keys) { $request[$key] = $fields[$key] }
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $guardPath
    $start.WorkingDirectory = $packageRoot
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $utf8
    $guard = [Diagnostics.Process]::Start($start)
    try {
        $bytes = $utf8.GetBytes(($request | ConvertTo-Json -Depth 6 -Compress))
        $guard.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
        $guard.StandardInput.Close()
        $out = $guard.StandardOutput.ReadToEndAsync()
        $err = $guard.StandardError.ReadToEndAsync()
        if (-not $guard.WaitForExit(10000)) {
            $guard.Kill()
            throw 'RUNTIME_GUARD_TIMEOUT: 启动检查未完成，学习服务没有被启动。'
        }
        if ($guard.ExitCode -ne 0 -or -not $out.Result) { throw 'RUNTIME_GUARD_FAILED: 启动检查未能写入诊断。' }
        return ($out.Result | ConvertFrom-Json)
    } finally { $guard.Dispose() }
}

function Publish-RuntimeAttempt([string]$stage, $exitCode = $null, [string]$errorCode = '') {
    if (-not $script:runtimeAttempt) { return }
    $fields = @{attemptId=$script:runtimeAttempt.attemptId;stage=$stage;errorCode=$errorCode}
    if ($null -ne $exitCode) { $fields.exitCode = $exitCode }
    if ($script:child) { $fields.childPid = $script:child.Id }
    $null = Invoke-RuntimeGuard 'finish' $fields
    if ($stage -ne 'ready') { $script:runtimeAttempt = $null }
}

function Start-StudyService([int]$port, [string]$instanceId) {
    $script = Join-Path $PSScriptRoot 'service.mjs'
    $data = Join-Path $profileDir 'data'
    $settings = [Diagnostics.ProcessStartInfo]::new()
    $settings.FileName = $runtimeRequest.executable
    $settings.Arguments = '"' + $script + '" --port ' + $port + ' --data-dir "' + $data + '" --instance-id ' + $instanceId
    $settings.WorkingDirectory = $packageRoot
    $settings.UseShellExecute = $false
    $settings.CreateNoWindow = $true
    $settings.RedirectStandardInput = $true
    $settings.RedirectStandardOutput = $true
    $settings.RedirectStandardError = $true
    $settings.StandardOutputEncoding = $utf8
    $settings.StandardErrorEncoding = $utf8
    $settings.EnvironmentVariables.Remove('ELECTRON_RUN_AS_NODE')
    if (-not ($noOpen -and $env:NODE_ENV -eq 'test')) {
        $settings.EnvironmentVariables.Remove('NODE_OPTIONS')
        $settings.EnvironmentVariables.Remove('NODE_PATH')
    }
    return [Diagnostics.Process]::Start($settings)
}

function Wait-Ready($process, $errors) {
    $line = $process.StandardOutput.ReadLineAsync()
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    while (-not $line.IsCompleted -and -not $process.HasExited -and $deadline.ElapsedMilliseconds -lt 12000) {
        $null = $line.Wait(80)
    }
    if ($line.IsCompleted -and $line.Result -and $line.Result.StartsWith('MENGYAN_READY ') -and -not $process.HasExited) {
        return ($line.Result.Substring(14) | ConvertFrom-Json)
    }
    if (-not $process.HasExited -and -not $process.WaitForExit(350)) {
        throw 'STARTUP_TIMEOUT: 梦研学习服务没有在规定时间内就绪。'
    }
    $script:nativeExit = [int]$process.ExitCode
    if ($errors.Wait(500) -and $errors.Result -match '(?m)^MENGYAN_ERROR EADDRINUSE\b') { return $null }
    $exit = '0x{0:X8}' -f $script:nativeExit
    throw ('NODE_START_FAILED: 随包 Node 退出 ' + $exit + '（' + $script:nativeExit + '）。')
}

function Request-ServiceStop($process) {
    if ($process -and -not $process.HasExited) {
        try { $process.StandardInput.WriteLine('shutdown'); $process.StandardInput.Flush() }
        catch [IO.IOException] { if (-not $process.HasExited) { throw } }
    }
}

try {
    $locked = Enter-StartupGate
    if (-not $locked) { throw 'STARTUP_BUSY: 另一个窗口正在启动同一份学习资料，请稍后重试。' }
    $identity = Read-JsonFile (Join-Path $packageRoot 'edition.json')
    if ($identity.edition -ne 'study' -or $identity.buildId -notmatch '^[a-zA-Z0-9_-]{1,80}$') {
        throw 'WRONG_EDITION: 找不到有效的学习版构建标识。'
    }
    $manifest = Read-JsonFile (Join-Path $packageRoot 'package-manifest.json')
    $runtimeEntry = $manifest.files.PSObject.Properties['runtime/node.exe']
    $guardEntry = $manifest.files.PSObject.Properties['desktop/RuntimeGuard.exe']
    $guardPath = Join-Path $PSScriptRoot 'RuntimeGuard.exe'
    if ($manifest.edition -ne 'study' -or $manifest.buildId -ne $identity.buildId -or
        $manifest.runtime.file -ne 'runtime/node.exe' -or -not $runtimeEntry -or $runtimeEntry.Value -notmatch '^[a-f0-9]{64}$') {
        throw 'RUNTIME_MANIFEST: 学习版清单与随包 Node 的记录不一致。'
    }
    if (-not $guardEntry -or -not [IO.File]::Exists($guardPath) -or
        (Get-FileDigest $guardPath) -ine $guardEntry.Value) {
        throw 'RUNTIME_GUARD_UNVERIFIED: 学习版启动检查组件缺失或与程序清单不符。'
    }
    $runtimeRequest = @{executable=(Join-Path $packageRoot 'runtime\node.exe');installationRoot=$packageRoot;
        sha256=$runtimeEntry.Value;releaseId=$identity.buildId;launchId=$bootstrapId;role='study.service';parentPid=$PID}
    if ($env:MENGYAN_RUNTIME_DIAGNOSTICS) { $runtimeRequest.diagnosticsRoot = $env:MENGYAN_RUNTIME_DIAGNOSTICS }

    $preferred = Read-JsonFile $addressFile
    if ($preferred -and ($preferred.port -isnot [int] -or $preferred.port -lt 4339 -or $preferred.port -gt 4359)) {
        throw 'INVALID_ADDRESS: 无法读取学习版原地址，请保留资料并检查 address.json。'
    }
    $existing = Read-JsonFile $recordFile
    if ($existing -and $preferred -and $existing.url -eq ('http://127.0.0.1:' + $preferred.port) -and
        (Has-LiveProcess $existing.pid $existing.pidStarted) -and (Has-LiveProcess $existing.controllerPid $existing.controllerStarted)) {
        $health = Read-Health $existing.url
        if (Matches-Instance $health $existing) {
            if ($health.closing) { throw 'SERVICE_CLOSING: 学习版正在退出，稍后双击可恢复原地址。' }
            if ($existing.buildId -ne $identity.buildId) { throw 'DIFFERENT_BUILD: 请先退出正在运行的学习版。' }
            Write-JsonFile $resultFile @{status='attached';url=$existing.url;instanceId=$existing.instanceId;pid=$existing.pid;
                launchId=$bootstrapId;startedAt=$launchedAt;buildId=$identity.buildId;component='study.service';stage='attached'}
            Open-StudyPage $existing.url
            exit 0
        }
        throw 'INSTANCE_NOT_READY: 原学习版正在运行，暂时无法核对服务状态，请稍后重试。'
    }
    if ($existing -and [IO.File]::Exists($recordFile)) { [IO.File]::Delete($recordFile) }

    $ports = if ($preferred) { @([int]$preferred.port) } else { @(4339..4359) }
    $instanceId = [Guid]::NewGuid().ToString()
    foreach ($port in $ports) {
        $nativeExit = $null
        $launchStage = 'runtime-guard'
        $decision = Invoke-RuntimeGuard 'begin' @{validationAllowed=$true}
        if ($decision.decision -ne 'allowed') {
            $known = if ($decision.firstFailure) { ' 原始错误 ' + $decision.firstFailure.exitHex + '。' } else { '' }
            throw ('RUNTIME_' + $decision.decision.ToUpperInvariant() + ': 暂停启动。' + $known + ' 诊断 ' + $decision.diagnosticFile)
        }
        $runtimeAttempt = $decision
        $launchStage = 'start-node'
        $child = Start-StudyService $port $instanceId
        $null = Invoke-RuntimeGuard 'attach' @{attemptId=$runtimeAttempt.attemptId;childPid=$child.Id}
        $stderrReader = $child.StandardError.ReadToEndAsync()
        $launchStage = 'wait-for-service'
        $ready = Wait-Ready $child $stderrReader
        if (-not $ready) {
            Publish-RuntimeAttempt 'failed' $nativeExit 'EADDRINUSE'
            $child.Dispose()
            $child = $null
            continue
        }

        $origin = 'http://127.0.0.1:' + $port
        if ($ready.url -ne $origin -or $ready.edition -ne 'study' -or $ready.buildId -ne $identity.buildId -or
            $ready.instanceId -ne $instanceId -or $ready.pid -ne $child.Id -or -not (Matches-Instance (Read-Health $origin) $ready)) {
            throw 'INSTANCE_MISMATCH: 启动服务的身份无法核对。'
        }
        if (-not $preferred) { Write-JsonFile $addressFile @{port=$port} }
        $active = @{
            url=$origin; pid=$child.Id; controllerPid=$PID; instanceId=$instanceId
            edition='study'; buildId=$ready.buildId; serverId=$ready.serverId
            pidStarted=$child.StartTime.ToUniversalTime().Ticks.ToString()
            controllerStarted=(Get-Process -Id $PID).StartTime.ToUniversalTime().Ticks.ToString()
        }
        $launchStage = 'service-ready'
        Publish-RuntimeAttempt 'ready'
        Write-JsonFile $recordFile $active
        Write-JsonFile $resultFile @{status='ready';url=$origin;instanceId=$instanceId;pid=$child.Id;launchId=$bootstrapId;
            startedAt=$launchedAt;component='study.service';buildId=$identity.buildId;runtimePath=$runtimeRequest.executable;
            stage=$launchStage;diagnosticFile=$runtimeAttempt.diagnosticFile;parentPid=$PID}
        break
    }
    if (-not $active) {
        if ($preferred) { throw ('EADDRINUSE: 学习版原端口 ' + $preferred.port + ' 正被占用。释放端口后重新双击，可继续原档案。') }
        throw 'EADDRINUSE: 学习版端口 4339–4359 暂时都被占用。'
    }
    $gate.ReleaseMutex()
    $locked = $false

    # The startup lock is free. This controller owns only this child's stdin for life.
    Open-StudyPage $active.url
    while (-not $child.HasExited) {
        $line = $child.StandardOutput.ReadLine()
        if ($null -eq $line) { break }
        if ($line -eq ('MENGYAN_SHUTDOWN ' + $active.instanceId)) { Request-ServiceStop $child }
    }
    $child.WaitForExit()
    Publish-RuntimeAttempt 'exited' $child.ExitCode
    $locked = Enter-StartupGate
    if ($locked) {
        $live = Read-JsonFile $recordFile
        if ($live.instanceId -eq $active.instanceId) {
            [IO.File]::Delete($recordFile)
            Write-JsonFile $resultFile @{status='stopped';url=$active.url;instanceId=$active.instanceId;pid=$active.pid;
                launchId=$bootstrapId;startedAt=$launchedAt;component='study.service';buildId=$identity.buildId;
                exitCode=$child.ExitCode;exitHex=('0x{0:X8}' -f $child.ExitCode)}
        }
    }
    exit $child.ExitCode
} catch {
    $message = $_.Exception.Message
    $diagnostic = if ($runtimeAttempt) { $runtimeAttempt.diagnosticFile } elseif ($decision) { $decision.diagnosticFile } else { $null }
    $failureCode = if ($message -match '^([A-Z][A-Z_0-9]+):') { $Matches[1] } else { 'STARTUP_FAILED' }
    if ($runtimeAttempt) {
        if ($child -and $child.HasExited) { $nativeExit = [int]$child.ExitCode }
        try { Publish-RuntimeAttempt 'failed' $nativeExit $failureCode } catch { }
    }
    if (-not $locked) { $locked = Enter-StartupGate }
    if ($locked) {
        Write-JsonFile $resultFile @{status='failed';message=$message;launchId=$bootstrapId;stage=$launchStage;errorCode=$failureCode;
            startedAt=$launchedAt;component='study.service';buildId=$identity.buildId;parentPid=$PID;
            childPid=if($child){$child.Id}else{$null};runtimePath=$runtimeRequest.executable;
            exitCode=$nativeExit;exitHex=if($null -ne $nativeExit){'0x{0:X8}' -f $nativeExit}else{$null};diagnosticFile=$diagnostic}
        if ($active -and (Read-JsonFile $recordFile).instanceId -eq $active.instanceId) { [IO.File]::Delete($recordFile) }
    }
    if (-not $noOpen) {
        Add-Type -AssemblyName System.Windows.Forms
        $null = [Windows.Forms.MessageBox]::Show($message + "`r`n`r`n诊断文件 " + $resultFile, '梦研学习版暂时没有打开')
    }
    exit 1
} finally {
    if ($child) {
        try { Request-ServiceStop $child } catch { }
        if (-not $child.HasExited -and -not $child.WaitForExit(1800)) { try { $child.Kill() } catch { } }
        $child.Dispose()
    }
    if ($locked) { $gate.ReleaseMutex() }
    $gate.Dispose()
}
