# Test fixture for one disposable GitHub-hosted VM only. Never part of the app.
# The hosted administrator token assigns new files to the Administrators group.
# Do not change token ownership, local security policy or existing user ACLs.
param([Parameter(Mandatory)][ValidateSet('smoke','team','transition','core','signed','ice')][string]$Suite)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:HOST_TYPE -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REPOSITORY -ne 'H1B0B0/agent-room') { throw 'Hosted CI only' }
$runner=[Security.Principal.WindowsIdentity]::GetCurrent()
if ($runner.Owner.Value -ne $runner.User.Value) {
    node --input-type=module -e 'import {winCreate} from "./v1/windows.ts"; import {existsSync} from "node:fs"; import assert from "node:assert/strict"; const p=process.env.RUNNER_TEMP+"\\rejected"; assert.throws(()=>winCreate(p), /token-owner/); assert(!existsSync(p))'
    if ($LASTEXITCODE) { throw 'Elevated token must fail before key generation' }
}
# One expiring, non-admin, local-only test principal. The random secret stays
# in the parent process. No login service or job secrets are passed through.
$user='ar'+[guid]::NewGuid().ToString('N').Substring(0,12)
$secret=ConvertTo-SecureString ('Br7!'+[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(36))) -AsPlainText -Force
$node=node -p 'process.execPath'
if ($LASTEXITCODE -ne 0 -or (& $node --version) -ne 'v24.24.0') { throw 'Check setup-node version' }
$base=Join-Path $env:RUNNER_TEMP $user
$src=Join-Path $base 'src'
$temp=Join-Path $base 'tmp'
$child=New-LocalUser -Name $user -Password $secret -AccountExpires (Get-Date).AddMinutes(55) -UserMayNotChangePassword
try {
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $child
    $null=New-Item -ItemType Directory -Path $base
    $acl=Get-Acl -LiteralPath $base
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($runner.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($child.SID,'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $base -AclObject $acl
    $null=New-Item -ItemType Directory -Path $src,$temp
    $acl=Get-Acl -LiteralPath $temp
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($child.SID,'Modify','ContainerInherit,ObjectInherit','None','Allow'))
    Set-Acl -LiteralPath $temp -AclObject $acl
    git archive --format=tar -o "$base/source.tar" HEAD
    if ($LASTEXITCODE) { throw 'Archive failed' }
    tar.exe -xf "$base/source.tar" -C $src
    if ($LASTEXITCODE) { throw 'Extraction failed' }
    Copy-Item -LiteralPath $node -Destination "$base/node.exe"
    if ((Get-FileHash -LiteralPath $node).Hash -ne (Get-FileHash -LiteralPath "$base/node.exe").Hash) { throw 'Unexpected Node binary' }
    $info=[Diagnostics.ProcessStartInfo]::new("$base/node.exe","review/native.mjs $Suite")
    $info.WorkingDirectory=$src
    $info.UserName=$user
    $info.Domain='.'
    $info.Password=$secret
    $info.LoadUserProfile=$true
    $info.UseShellExecute=$false
    $info.RedirectStandardOutput=$true
    $info.RedirectStandardError=$true
    $info.Environment.Clear()
    foreach ($k in 'SystemRoot','WINDIR','ComSpec','ProgramFiles','SystemDrive','PATHEXT','PROCESSOR_ARCHITECTURE') {
        $info.Environment[$k]=[Environment]::GetEnvironmentVariable($k)
    }
    $info.Environment['TEMP']=$temp
    $info.Environment['TMP']=$temp
    $info.Environment['Path']="$base;$env:SystemRoot\System32;$env:SystemRoot;$env:ProgramFiles\Git\cmd"
    if ($Suite -eq 'ice') {
        foreach ($k in 'AGENT_ROOM_NICE_PATH','AGENT_ROOM_PYTHON') {
            $file=[Environment]::GetEnvironmentVariable($k)
            if (!$file -or !(Test-Path -PathType Leaf -LiteralPath $file)) { throw "Missing ICE runtime $k" }
            $info.Environment[$k]=$file
        }
    }
    $p=[Diagnostics.Process]::Start($info)
    $out=$p.StandardOutput.ReadToEndAsync()
    $err=$p.StandardError.ReadToEndAsync()
    $p.WaitForExit()
    [Console]::Write($out.Result)
    [Console]::Error.Write($err.Result)
    if ($p.ExitCode -ne 0) { throw "Standard-user test failed ($Suite)" }
} finally {
    Remove-LocalUser -SID $child.SID
    $secret.Dispose()
    # The VM is discarded. Never follow links in the test user's directory.
}
