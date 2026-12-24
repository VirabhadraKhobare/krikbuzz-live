# Security scan: simulate the .gitignore rules against every file in the repo
# (excluding node_modules/.next as git would) and report any file that contains
# secret-looking content and is NOT ignored - i.e. anything that would end up
# on GitHub. Run: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/security-scan.ps1
param([string]$Root = (Get-Location).Path)

$patterns = @(
  'SI' + '_SECRET',
  'password\s*=\s*["''][^"'']{6,}',
  'apikey\s*[:=]\s*["''][A-Za-z0-9]{16,}',
  'JWT[_A-Z]*\s*[:=]\s*["''][^"'']{10,}',
  'postgres(ql)?://[^\s]*:[^\s@]{4,}@'
)

$gitignore = Get-Content (Join-Path $Root '.gitignore')
function Test-Ignored($rel) {
  foreach ($rule in $gitignore) {
    $r = $rule.Trim()
    if (-not $r -or $r.StartsWith('#')) { continue }
    $neg = $r.StartsWith('!')
    if ($neg) { $r = $r.Substring(1) }
    $rx = '^' + ([regex]::Escape($r) -replace '\\\*\*/', '.*' -replace '\\\*', '[^/]*' -replace '/$', '.*') + '$'
    if ($rel -match $rx) { return (-not $neg) }
    if ($r -notmatch '[./]' -and $rel -match ('^' + [regex]::Escape($r) + '(/|$)')) { return (-not $neg) }
  }
  return $false
}

$files = Get-ChildItem $Root -Recurse -Force -File |
Where-Object { $_.FullName -notmatch '\\node_modules\\|\\.next\\|\\.git\\' }

$problems = @()
foreach ($f in $files) {
  $rel = $f.FullName.Substring($Root.Length).TrimStart('\', '/') -replace '\\', '/'
  if (Test-Ignored $rel) { continue }
  if ($f.Length -gt 2MB) { continue }
  $text = [System.IO.File]::ReadAllText($f.FullName)
  if (-not $text) { continue }
  foreach ($p in $patterns) {
    if ($text -match $p) { $problems += ("{0}  ->  matches {1}" -f $rel, $p); break }
  }
}

if ($problems) { "FILES THAT WOULD LEAK SECRETS:"; $problems } else { "OK - no secrets in files that would be committed." }
