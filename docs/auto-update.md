# Автообновление Neogara: пошаговая настройка

## Что уже сделано в коде

Оба updater’а поддерживают **два режима** и сами выбирают нужный по наличию токена:

| Ситуация | Токен у пользователя | Как работает |
| --- | --- | --- |
| Репозиторий **публичный** (рекомендуется) | не нужен | Обычные запросы к GitHub API и release-ассетам без авторизации |
| Репозиторий **приватный** | нужен read-only токен | Те же запросы, но с заголовком `Authorization` — только к `api.github.com` |

- **Electron** (`electron/updater.cjs`): в упакованной Windows-сборке проверка через 10 секунд после запуска и далее каждые 6 часов. С токеном — приватный GitHub-провайдер (`private: true`, токен передаётся только в памяти через `setFeedURL` и никуда не записывается), без токена — публичный. Обновление скачивается само (`autoDownload = true`) и устанавливается при закрытии (`autoInstallEvent = 'onQuit'`).
- **Tauri** (`src-tauri/src/updater.rs`): тот же цикл 10 с / 6 ч. Токен опционален: заголовок `Authorization` добавляется только если токен задан, манифест `latest.json` и ассеты при этом в обоих режимах резолвятся через API-URL. Установка — в passive-режиме NSIS (`installMode: passive` в `tauri.conf.json`).
- Подписи: Electron подписывает `latest.yml` ключом Ed25519 (публичный ключ встраивается в `app-update.yml` при сборке), Tauri — minisign-подписью из `latest.json` (проверяется по `pubkey` в `tauri.conf.json`).

> ⚠️ Главная оговорка: автообновление сработает только у установок, собранных **после** добавления секретов (публичный ключ встраивается при сборке). Текущий неподписанный `.exe` обновляться сам не умеет — первую подписанную версию нужно один раз поставить вручную (шаг 7), дальше обновления придут сами.

## Что осталось сделать вручную — по порядку

### Шаг 1. Ключи подписи (уже созданы, повторно делать не нужно)

В рабочем пространстве уже лежат две пары ключей в игнорируемой git папке `.updater-keys/` (в репозиторий и в коммиты они не попадают):

- `electron-update-private.pem` / `electron-update-public.pem` — пара Electron (Ed25519), совпадают друг с другом;
- `tauri-updater.key` / `tauri-updater.key.pub` — пара Tauri; публичная часть уже совпадает с `plugins.updater.pubkey` в `src-tauri/tauri.conf.json`.

⚠️ Приватные ключи нельзя коммитить, публиковать и присылать в чат. Если этих файлов на вашем компьютере нет, сгенерируйте заново в корне репозитория:

```bash
npx electron-builder create-update-key -o .updater-keys/electron-update-private.pem
npx tauri signer generate -w .updater-keys/tauri-updater.key
```

Если Tauri-ключ пересоздан — новый публичный ключ из `tauri-updater.key.pub` нужно вписать в `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`) и закоммитить.

### Шаг 2. Добавить секреты в GitHub

Репозиторий → **Settings → Secrets and variables → Actions → New repository secret**:

| Секрет | Значение |
| --- | --- |
| `ELECTRON_BUILDER_UPDATE_SIGN_KEY` | Приватный PEM-ключ Electron из шага 1, закодированный в base64 одной строкой |
| `TAURI_SIGNING_PRIVATE_KEY` | Всё содержимое `tauri-updater.key` целиком |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Только если при генерации Tauri-ключа задавали пароль |

Удобнее всего из Git Bash в корне репозитория (значения при этом никуда в открытый текст не выводятся):

```bash
gh secret set ELECTRON_BUILDER_UPDATE_SIGN_KEY --repo xenon-jpg/Neogara \
  < <(base64 -w 0 .updater-keys/electron-update-private.pem)
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo xenon-jpg/Neogara \
  < .updater-keys/tauri-updater.key
```

PowerShell-вариант первой команды:

```powershell
gh secret set ELECTRON_BUILDER_UPDATE_SIGN_KEY --body ([Convert]::ToBase64String([IO.File]::ReadAllBytes('.updater-keys/electron-update-private.pem')))
```

### Шаг 3. Смержить PR в `main`

Релизный workflow (`workflow_dispatch`) запускается из `main`, поэтому код автообновления сначала должен попасть в главную ветку: смержить PR из ветки `arena/6898adb0-neogara` в `main`. Версия в этом PR уже поднята до **0.3.1** во всех местах: `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`.

### Шаг 4. Решить про видимость репозитория

**Вариант А — публичный репозиторий (рекомендуется):** пользователям не нужен никакой токен, обновления работают «как у всех программ».

1. Репозиторий → **Settings → General → Danger Zone → Change repository visibility → Public**.
2. На тестовой машине убедиться, что старые токены не заданы (иначе приложение уйдёт в приватный режим): в новом окне PowerShell `echo $env:NEOGARA_GITHUB_TOKEN` должно быть пустым. Если задано: `[Environment]::SetEnvironmentVariable('NEOGARA_GITHUB_TOKEN', $null, 'User')` и перезапустить приложение.

**Вариант Б — оставить приватным:** тогда на каждом компьютере с Neogara нужен токен только на чтение этого репозитория:

1. GitHub → Settings профиля → Developer settings → Personal access tokens → **Fine-grained tokens** → только `xenon-jpg/Neogara`, Permissions: Metadata Read-only, Contents Read-only.
2. На каждом компьютере (PowerShell):

```powershell
setx NEOGARA_GITHUB_TOKEN "github_pat_..."
```

`setx` действует на новые процессы — приложение нужно перезапустить.

### Шаг 5. Запустить релиз

1. GitHub → **Actions → Windows installer → Run workflow**, ветка **main**.
2. В поле `release_tag` ввести **`v0.3.1`** (тег должен совпадать с версией в файлах и быть новым — опубликованный тег повторно использовать нельзя; черновик от упавшего запуска можно переиспользовать).
3. Автоматически произойдёт:
   - job **Build Windows x64 installer**: сборка Electron NSIS, проверка секрета подписи, подпись `latest.yml`, проверка, что публичный ключ в `app-update.yml` соответствует секрету и в конфиге нет учётных данных;
   - job **Build and publish Tauri updater release**: сборка Tauri NSIS с подписанным `latest.json`, создание **черновика** релиза;
   - job **Publish GitHub Release**: загрузка Electron-ассетов (`.exe`, `latest.yml`, `.blockmap`) в тот же релиз и публикация релиза.
4. Дождаться зелёного завершения всех трёх job’ов (обычно 15–25 минут).

### Шаг 6. Поставить первую подписанную версию вручную

Скачать из релиза `Neogara-Setup-0.3.1-x64.exe` (Electron) или Tauri-инсталлятор и установить **поверх** старой версии — это «bootstrap»-установка, в которой уже вшиты правильные публичные ключи. Без этого шага автообновление не заработает: ранее собранный `.exe` ключей не содержит.

### Шаг 7. Проверить автообновление на следующей версии

1. Поднять версию, например до `0.3.2`, во всех четырёх местах (или попросить агента сделать коммит).
2. Повторить шаг 5 с тегом `v0.3.2`.
3. Запустить установленную `0.3.1`: через ~10 секунд после старта приложение проверит релизы, скачает обновление и установит его при закрытии (Electron) / сразу в passive-режиме (Tauri).

## Частые проблемы

- **Workflow падает на «Check Electron/Tauri signing key»** — не задан секрет из шага 2.
- **Старая версия не обновляется, хотя релиз опубликован** — установка собрана без секретов (нет публичного ключа): переустановите вручную актуальный подписанный инсталлятор (шаг 6).
- **Обновления не приходят на публичном репозитории** — на машине задан `NEOGARA_GITHUB_TOKEN`/`GH_TOKEN` от другого аккаунта без доступа: приложение идёт в приватный режим и получает 404. Снимите переменную (шаг 4А) и перезапустите приложение.
- **Обновления не приходят на приватном репозитории** — токен не задан, приложение запущено из `npm run dev` (updater в dev отключён) или переменная задана после запуска процесса.
- **«Release is already published»** — тег уже опубликован; выберите новый тег (шаг 5.2).
- **GitHub API отдаёт 403/rate limit без токена** — публичный режим ограничен 60 запросами/час с одного IP; для обычной проверки этого достаточно, приложение повторит попытку через 6 часов.
