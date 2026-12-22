param([ValidateSet('snapshot','restore')][string]$Mode,[string]$Target,[string]$Snapshot)
$ErrorActionPreference = 'Stop'
$base = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$expected = [IO.Path]::GetFullPath($Target).TrimEnd('\')
function MatchingEntries {
  @(Get-ChildItem -LiteralPath $base -ErrorAction SilentlyContinue | ForEach-Object {
    $item = Get-ItemProperty -LiteralPath $_.PSPath
    if ($item.InstallLocation -and $item.DisplayName -eq 'Manim Studio') {
      $location = [IO.Path]::GetFullPath([string]$item.InstallLocation).TrimEnd('\')
      if ($location -eq $expected) { [PSCustomObject]@{ Key = $_.PSChildName; Version = [string]$item.DisplayVersion } }
    }
  })
}
if ($Mode -eq 'snapshot') {
  ConvertTo-Json -InputObject @(MatchingEntries) | Set-Content -LiteralPath $Snapshot -Encoding UTF8
} else {
  $before = @(Get-Content -LiteralPath $Snapshot -Raw | ConvertFrom-Json)
  foreach ($entry in @(MatchingEntries)) {
    if ($entry.Key -notmatch '^[A-Za-z0-9{}.\-_]+$') { throw 'Invalid uninstall key' }
    $key = Join-Path $base $entry.Key
    $old = @($before | Where-Object { $_.Key -eq $entry.Key })
    if ($old.Count -eq 1) {
      Set-ItemProperty -LiteralPath $key -Name DisplayVersion -Value $old[0].Version
    } elseif ($old.Count -eq 0) {
      # Only remove a newly created entry that still names this exact test/app directory.
      Remove-Item -LiteralPath $key -Recurse
    } else { throw 'Ambiguous previous uninstall record' }
  }
}
