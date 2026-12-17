param([ValidateSet('protect','open')][string]$Action)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Action -eq 'protect') {
    $value = [System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope)
} else {
    $value = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,$scope)
}
[Console]::Write([Convert]::ToBase64String($value))
