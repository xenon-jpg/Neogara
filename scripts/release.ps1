<#
.SYNOPSIS
  Локальный релиз Neogara без GitHub Actions (когда минуты/биллинг CI недоступны).

.DESCRIPTION
  Повторяет шаги windows-installer.yml на твоём ПК:
    1. npm install (если нет node_modules) + сборка фронтенда;
    2. Electron NSIS-инсталлер с подписью latest.yml ключом из .updater-keys;
    3. (опционально, -Tauri) сборка Tauri + подпись + latest.json по шаблону
       предыдущего опубликованного релиза;
    4. создаёт черновик релиза (или использует существующий), заливает ассеты
       через gh и публикует.

  Ключи ищутся в .updater-keys\ рядом с корнем репозитория (как у тебя на ПК),
  значения нигде не печатаются и не пишутся в файлы. Пути можно переопределить
  параметрами -ElectronKeyPath / -TauriKeyPath / -TauriPasswordPath либо
  переменными окружения ELECTRON_BUILDER_UPDATE_SIGN_KEY /
  TAURI_SIGNING_PRIVATE_KEY / TAURI_SIGNING_PRIVATE_KEY_PASSWORD.

.PARAMETER Tag
  Тег релиза, например v0.4.0. Версия в package.json должна совпадать
  (либо сначала используй -BumpTo).

.PARAMETER BumpTo
  Новая версия вида 0.4.1: пропатчит package.json, package-lock.json,
  src-tauri\tauri.conf.json и src-tauri\Cargo.toml до сборки.

.PARAMETER Tauri
  Дополнительно собрать Tauri (нужен Rust). Без этого флага — только Electron:
  для существующего черновика v0.4.0 этого достаточно (Tauri-ассеты уже там).

.PARAMETER DraftOnly
  Не публиковать релиз: оставить черновиком после загрузки ассетов.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Tag v0.4.0
  # Дольёт Electron-ассеты в существующий черновик v0.4.0 и опубликует его.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -BumpTo 0.4.1 -Tauri
  # Поднимет версию до 0.4.1, соберёт Electron + Tauri, создаст и опубликует релиз.
#>
[CmdletBinding()]
param(
  [string]$Tag,
  [string]$BumpTo,
  [switch]$Tauri,
  [switch]$DraftOnly,
  [string]$ElectronKeyPath,
  [string]$TauriKeyPath,
  [string]$TauriPasswordPath,
  [string]$KeysDir
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Repo = 'xenon-jpg/Neogara'
$ReleaseDir = Join-Path $Root 'release'
$TempDir = Join-Path $Root '.release-tmp'
if (-not $KeysDir) { $KeysDir = Join-Path $Root '.updater-keys' }

function Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Die([string]$Text) { Write-Error $Text; exit 1 }

function Invoke-Native([string]$File, [string[]]$Arguments) {
  Write-Host "+ $File $($Arguments -join ' ')"
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { Die "$File завершился с кодом $LASTEXITCODE" }
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $encoding = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}

function Find-KeyFile([string[]]$Patterns) {
  if (-not (Test-Path $KeysDir)) { return $null }
  foreach ($pattern in $Patterns) {
    $found = Get-ChildItem -Path $KeysDir -File -Filter $pattern |
      Where-Object { $_.Name -notmatch '\.pub($|\.)|public' } |
      Select-Object -First 1
    if ($found) { return $found.FullName }
  }
  return $null
}

# --- инструменты ------------------------------------------------------------
Step 'Проверка инструментов'
foreach ($tool in 'node', 'npm', 'gh') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Die "Не найден $tool. Поставь Node 22 и GitHub CLI (gh auth login)."
  }
}
& gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Die 'gh не авторизован: выполни gh auth login на этом ПК.' }
if ($Tauri -and -not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  Die 'Для -Tauri нужен Rust (cargo). Поставь rustup или убери -Tauri.'
}

# --- версия -------------------------------------------------------------------
function Replace-Count([string]$Text, [string]$Pattern, [string]$Replacement, [int]$Count) {
  return [regex]::Replace($Text, $Pattern, $Replacement, $Count)
}

$pkgPath = Join-Path $Root 'package.json'
$pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
$currentVersion = $pkg.version

if ($BumpTo) {
  if ($BumpTo -notmatch '^\d+\.\d+\.\d+$') { Die "-BumpTo должен быть вида 0.4.1, получено: $BumpTo" }
  Step "Поднимаю версию $currentVersion -> $BumpTo"
  $escOld = [regex]::Escape($currentVersion)
  $files = @(
    @{ Path = $pkgPath; Pattern = """version"":\s*""$escOld"""; Repl = """version"": ""$BumpTo"""; Count = 1 },
    @{ Path = (Join-Path $Root 'package-lock.json'); Pattern = """version"":\s*""$escOld"""; Repl = """version"": ""$BumpTo"""; Count = 2 },
    @{ Path = (Join-Path $Root 'src-tauri\tauri.conf.json'); Pattern = """version"":\s*""$escOld"""; Repl = """version"": ""$BumpTo"""; Count = 1 },
    @{ Path = (Join-Path $Root 'src-tauri\Cargo.toml'); Pattern = "(?m)^(version\s*=\s*)""$escOld"""; Repl = "`${1}""$BumpTo"""; Count = 1 }
  )
  foreach ($f in $files) {
    $text = Get-Content $f.Path -Raw
    $new = Replace-Count $text $f.Pattern $f.Repl $f.Count
    if ($new -eq $text) { Die "Не нашёл версию $currentVersion в $($f.Path)" }
    Write-Utf8NoBom $f.Path $new
  }
  $currentVersion = $BumpTo
  $Tag = "v$BumpTo"
}

if (-not $Tag) { Die 'Укажи -Tag v0.4.0 или -BumpTo 0.4.1' }
if ($Tag -notmatch '^v\d+\.\d+\.\d+$') { Die "Тег должен быть вида v0.4.0, получено: $Tag" }
$Version = $Tag.TrimStart('v')
if ($Version -ne $currentVersion) {
  Die "Версия в package.json ($currentVersion) не совпадает с тегом $Tag. Сначала -BumpTo $Version или поправь файлы вручную."
}
Write-Host "Релиз: $Tag (версия $Version)"

# --- ключи (только в env текущего процесса, без печати) -----------------------
Step 'Ключи подписи'
if (-not $env:ELECTRON_BUILDER_UPDATE_SIGN_KEY) {
  if (-not $ElectronKeyPath) { $ElectronKeyPath = Find-KeyFile @('*electron*key*', '*electron*', '*update*sign*') }
  if (-not $ElectronKeyPath -or -not (Test-Path $ElectronKeyPath)) {
    Die "Не найден ключ Electron. Положи его в .updater-keys\ или задай ELECTRON_BUILDER_UPDATE_SIGN_KEY / -ElectronKeyPath."
  }
  $raw = (Get-Content $ElectronKeyPath -Raw).Trim()
  if ($raw -match 'BEGIN .*PRIVATE KEY') {
    $env:ELECTRON_BUILDER_UPDATE_SIGN_KEY = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($raw))
  } else {
    $env:ELECTRON_BUILDER_UPDATE_SIGN_KEY = ($raw -replace '\s', '')
  }
  Write-Host "Electron-ключ: $ElectronKeyPath"
}

if ($Tauri) {
  if (-not $env:TAURI_SIGNING_PRIVATE_KEY) {
    if (-not $TauriKeyPath) { $TauriKeyPath = Find-KeyFile @('*tauri*key*', '*tauri*') }
    if (-not $TauriKeyPath -or -not (Test-Path $TauriKeyPath)) {
      Die "Не найден ключ Tauri. Положи его в .updater-keys\ или задай TAURI_SIGNING_PRIVATE_KEY / -TauriKeyPath."
    }
    $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $TauriKeyPath -Raw).Trim()
    Write-Host "Tauri-ключ: $TauriKeyPath"
  }
  if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
    if (-not $TauriPasswordPath) { $TauriPasswordPath = Find-KeyFile @('*password*', '*tauri*pass*') }
    if ($TauriPasswordPath -and (Test-Path $TauriPasswordPath)) {
      $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content $TauriPasswordPath -Raw).Trim()
      Write-Host "Tauri-пароль: из файла"
    } else {
      $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
      Write-Host 'Tauri-пароль: пустой (файл пароля не найден)'
    }
  }
}

# --- зависимости и фронтенд ----------------------------------------------------
Step 'Зависимости и фронтенд'
if (-not (Test-Path (Join-Path $Root 'node_modules'))) {
  Invoke-Native 'npm' @('ci', '--no-audit', '--no-fund')
}
Invoke-Native 'npm' @('run', 'build')

# --- Electron --------------------------------------------------------------------
Step 'Electron NSIS (подписанный latest.yml)'
if (Test-Path $ReleaseDir) { Remove-Item $ReleaseDir -Recurse -Force }
Invoke-Native 'npm' @('run', 'dist:win')

$latestYml = Join-Path $ReleaseDir 'latest.yml'
if (-not (Test-Path $latestYml)) { Die "Нет $latestYml — сборка Electron не дала манифест обновлений." }
if (-not (Select-String -Path $latestYml -Pattern '^(signature|signatures):' -Quiet)) {
  Die 'latest.yml без подписи: ключ ELECTRON_BUILDER_UPDATE_SIGN_KEY не подхватился. Релиз не публикую.'
}
$electronAssets = @(Get-ChildItem $ReleaseDir -File | Where-Object {
  $_.Name -like '*.exe' -or $_.Name -like '*.blockmap' -or $_.Name -eq 'latest.yml'
})
if (-not ($electronAssets | Where-Object Extension -eq '.exe')) { Die 'В release\ нет .exe инсталлера.' }
$electronAssets.FullName | ForEach-Object { Write-Host "  $_" }

# --- Tauri (опционально) ---------------------------------------------------------
$tauriAssets = @()
if ($Tauri) {
  Step 'Tauri NSIS + подпись'
  Invoke-Native 'npx' @('tauri', 'build', '--bundles', 'nsis')
  $nsisDir = Join-Path $Root 'src-tauri\target\release\bundle\nsis'
  $builtExe = Get-ChildItem $nsisDir -File -Filter '*_x64-setup.exe' | Select-Object -First 1
  if (-not $builtExe) { Die "В $nsisDir нет *_x64-setup.exe" }
  $builtSig = Get-Item "$($builtExe.FullName).sig" -ErrorAction SilentlyContinue
  if (-not $builtSig) { Die "Нет подписи $($builtExe.Name).sig — tauri build не подписал установщик." }

  New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
  $tauriExeName = "Neogara-Tauri-Setup-$Version-x64.exe"
  $tauriExeCopy = Join-Path $TempDir $tauriExeName
  Copy-Item $builtExe.FullName $tauriExeCopy -Force
  Copy-Item $builtSig.FullName "$tauriExeCopy.sig" -Force
  $tauriAssets = @($tauriExeCopy, "$tauriExeCopy.sig")
  Write-Host "  $tauriExeName (+ .sig)"
}

# --- черновик релиза --------------------------------------------------------------
Step 'Релиз на GitHub'
$draftJson = & gh release view $Tag --repo $Repo --json isDraft 2>$null
if ($LASTEXITCODE -eq 0) {
  $isDraft = ($draftJson | ConvertFrom-Json).isDraft
  if (-not $isDraft) { Die "Релиз $Tag уже опубликован. Поставь новую версию (-BumpTo), опубликованный релиз не трогаем." }
  Write-Host "Использую существующий черновик $Tag"
} else {
  $dirtyVersionFiles = & git status --porcelain -- package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml
  if ($dirtyVersionFiles) {
    Die 'Версионные файлы изменены, но не запушены: тег укажет на старый коммит в main. Сначала закоммить и запушь бамп версии.'
  }
  Invoke-Native 'gh' @('release', 'create', $Tag, '--repo', $Repo, '--draft', '--target', 'main',
    '--title', "Neogara $Tag",
    '--notes', 'Windows x64 Electron and Tauri installers. CI installers are unsigned; updater manifests are signed. Локальная сборка scripts\release.ps1.')
}

# --- Tauri-обёртка: latest.json по шаблону прошлого релиза -------------------------
if ($Tauri) {
  Step 'Tauri latest.json'
  # Сначала заливаем exe+sig, чтобы знать asset id для URL в манифесте.
  $uploadArgs = @('release', 'upload', $Tag, '--repo', $Repo, '--clobber') + $tauriAssets
  Invoke-Native 'gh' $uploadArgs

  $prevTag = & gh api "repos/$Repo/releases/latest" --jq .tag_name
  if (-not $prevTag) { Die 'Не нашёл предыдущий опубликованный релиз для шаблона latest.json.' }
  $templateDir = Join-Path $TempDir 'template'
  New-Item -ItemType Directory -Force -Path $templateDir | Out-Null
  Invoke-Native 'gh' @('release', 'download', $prevTag, '--repo', $Repo, '--pattern', 'latest.json', '--dir', $templateDir, '--clobber')
  $manifest = Get-Content (Join-Path $templateDir 'latest.json') -Raw | ConvertFrom-Json

  $releaseId = & gh api "repos/$Repo/releases" --jq "[.[] | select(.tag_name == `"$Tag`")][0].id"
  if (-not $releaseId) { Die 'Не нашёл id черновика для asset URL.' }
  $tauriExeName = "Neogara-Tauri-Setup-$Version-x64.exe"
  $assetId = & gh api "repos/$Repo/releases/$releaseId/assets" --jq ".[] | select(.name == `"$tauriExeName`") | .id"
  if (-not $assetId) { Die "Не нашёл asset id для $tauriExeName после загрузки." }

  $platform = $manifest.platforms.PSObject.Properties | Select-Object -First 1
  if (-not $platform) { Die 'В шаблоне latest.json нет platforms.' }
  $platform.Value.signature = (Get-Content ($tauriAssets[0] + '.sig') -Raw).Trim()
  $platform.Value.url = "https://api.github.com/repos/$Repo/releases/assets/$assetId"
  $manifest.version = $Version
  $manifest.pub_date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $manifestPath = Join-Path $TempDir 'latest.json'
  Write-Utf8NoBom $manifestPath ($manifest | ConvertTo-Json -Depth 10)
  Invoke-Native 'gh' @('release', 'upload', $Tag, '--repo', $Repo, '--clobber', $manifestPath)
  $tauriAssets = @()  # уже залиты выше
}

# --- загрузка Electron-ассетов и публикация ----------------------------------------
Step 'Загрузка ассетов и публикация'
$allAssets = @($electronAssets.FullName) + $tauriAssets
$finalUploadArgs = @('release', 'upload', $Tag, '--repo', $Repo, '--clobber') + $allAssets
Invoke-Native 'gh' $finalUploadArgs

if ($DraftOnly) {
  Write-Host "`nГотово (черновик): $Tag — ассеты залиты, релиз не опубликован (`-DraftOnly`)." -ForegroundColor Green
} else {
  Invoke-Native 'gh' @('release', 'edit', $Tag, '--repo', $Repo, '--draft=false')
  Write-Host "`nГотово: $Tag опубликован. Установленные версии подтянут обновление сами." -ForegroundColor Green
}
Write-Host "https://github.com/$Repo/releases/tag/$Tag"
