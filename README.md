# Neogara

Neogara — десктопный браузер для Windows.

## Что уже работает

- несколько вкладок с переключением, закрытием и восстановлением после перезапуска;
- инкогнито-вкладки в Electron desktop-версии с изолированной in-memory cookie-сессией: приватная история, вкладки и данные сессии не сохраняются, а после закрытия последней приватной вкладки очищаются; Tauri использует отдельный process-specific profile и native incognito где поддерживается, но не обещает идентичную изоляцию;
- настоящая навигация через Electron `<webview>` в desktop-версии;
- picture-in-picture для настоящего `HTMLVideoElement`: в Electron вход и выход используют API видео и события guest preload; в Tauri тот же helper вызывается через Rust `eval_with_callback`, а состояние передаётся в интерфейс. Реальное поведение нативного PiP в Tauri ещё требует проверки на реальном WebView; отдельное окно или reparented webview не имитируются;
- внутренняя страница настроек использует канонический адрес `neogara:`; старые алиасы распознаются и мигрируются при восстановлении вкладок;
- адресная строка: URL, домены и поисковые запросы;
- поиск по Brave Search (по умолчанию), Яндексу, Google или DuckDuckGo;
- кнопки назад, вперёд, обновления и домашней страницы;
- история с поиском и очисткой;
- закладки, панель закладок и горячая клавиша `Ctrl+D`;
- загрузка файлов в системную или выбранную папку и панель прогресса;
- тёмная, светлая и системная темы, настройки поисковой системы, домашней страницы и масштаба страниц;
- локально встроенный Google Sans с кириллицей (OFL, лицензия в `public/fonts/GoogleSans-OFL.txt`);
- настройки с разделами: приватность, история, вкладки, загрузки, горячие клавиши и сброс параметров; сохранённые значения проверяются и применяются при перезапуске;
- общие разрешения сайтов и индивидуальные правила для камеры, микрофона, уведомлений, геолокации, буфера обмена, захвата экрана, MIDI, датчиков, шрифтов, окон, указателя и файловой системы; неподдерживаемые native webview варианты отключены;
- горячие клавиши `Ctrl/Cmd+L`, `Ctrl/Cmd+K`, `Ctrl/Cmd+T`, `Ctrl/Cmd+Shift+N` (инкогнито), `Ctrl/Cmd+W`, `Ctrl+Tab`, `Alt+←/→`, `F5`;
- блокировщик рекламы и трекеров в Electron desktop-версии на списках [Brave](https://github.com/brave/adblock-lists), EasyList и uBlock Origin, с переключателем в настройках; в Tauri этот переключатель отключён из-за отсутствия эквивалентного API;
- минималистичный стартовый экран с рабочим полем поиска в центре и глазом в верхнем правом углу: Canvas-рендер с procedural 3D-взглядом, морганием и OVERDRIVE;
- обычная глазная иконка и favicon;
- адаптивный интерфейс для небольшого окна.

## Быстрый запуск

Требуется Node.js 22.12+ и npm (для актуального Electron).

```bash
npm install
npm run dev
```

Открой [http://localhost:5173](http://localhost:5173). Это веб-предпросмотр интерфейса: в нём внешние сайты открываются в iframe там, где сайт разрешает встраивание, либо в новой вкладке. Многие сайты блокируют iframe — это ограничение браузеров, а не Neogara. Сетевой блокировщик рекламы и инкогнито доступны в desktop-версии; веб-превью не может изолировать cookies и изменять запросы cross-origin iframe, поэтому приватный режим в нём заблокирован. В веб-превью история сохраняет явно открытые адреса, но не может надёжно отследить внутреннюю навигацию iframe или перехватить `window.open`; соответствующий переключатель ссылок в новой вкладке отключён с пояснением.

## Tauri + Rust (native shell)

Tauri v2 и Rust добавлены как нативная оболочка с общим React/TypeScript-интерфейсом. Требуются Rust/Cargo и системные зависимости Tauri.

```bash
npm run tauri:dev
# или собрать приложение:
npm run tauri:build
```

Rust-команды отвечают за управление окном, безопасные HTTP(S) ссылки, папку загрузок и экспорт текста через нативный диалог. Подробности и текущие ограничения Tauri описаны в `src-tauri/README.md`, а построчное сравнение возможностей — в [матрице parity](docs/native-parity.md).

## Desktop-версия Electron (reference native fallback)

```bash
npm run electron:dev
```

или собрать интерфейс и запустить приложение:

```bash
npm run build
npm run electron
```

Desktop-версия использует настоящий нативный webview, поэтому она открывает обычные сайты без ограничения iframe. Окно без системной рамки, управление окном и загрузки связаны через безопасный preload IPC bridge.

### Linux

Electron требует стандартные графические библиотеки системы. Для Debian/Ubuntu обычно нужны:

```bash
sudo apt install libnss3 libatk-bridge2.0-0 libgtk-3-0 libxss1 libasound2
```

Также нужен графический сеанс. Локально в headless-среде используй Xvfb; CI запускает desktop-окно под Xvfb и выполняет interaction E2E.

## Windows установщик

`.github/workflows/windows-installer.yml` собирает NSIS `.exe` для Windows x64 на `windows-latest` и сохраняет artifact в GitHub Actions. После попадания workflow в `main` его можно запустить вручную: **Actions → Windows installer → Run workflow**, выбрав ветку и `release_tag`, например `v0.1.0`. Workflow создаст или обновит GitHub Release и загрузит туда `.exe`.

Локальная Windows-сборка:

```bat
npm ci
npm run build
npm run dist:win
```

Файл появится в `release/`. CI-сборка пока unsigned: Windows SmartScreen может показать предупреждение до появления code signing certificate.

## Автоматические обновления (Electron + Tauri)

Обе desktop-оболочки умеют проверять обновления без повторной ручной загрузки установщика. В packaged Windows-сборке проверка выполняется через 10 секунд после запуска и затем каждые 6 часов. Найденный update скачивается автоматически; Electron применяет его при нормальном закрытии приложения, а Tauri запускает NSIS installer в passive mode и перезапускает приложение на платформах, где это требуется. Development, web preview и smoke-launch не обращаются к update feed.

Текущий опубликованный канал — Windows x64 NSIS. Для Tauri в этом репозитории требуется Rust **1.94 или новее** (задано в `src-tauri/Cargo.toml`). React и preload не получают updater API или runtime token: он остаётся в Electron main process или Rust process.

### Токен нужен только для приватного репозитория

Оба updater’а сами выбирают режим: если токен задан в окружении desktop-процесса, используется authenticated private GitHub feed; если токена нет, используется обычный публичный GitHub feed — он работает, когда репозиторий публичный, и пользователям ничего настраивать не нужно.

Пока репозиторий **private**, токен обязателен. Создайте fine-grained Personal Access Token с доступом только к `xenon-jpg/Neogara` и permission **Contents: Read** (без write). Не используйте token с широкими правами и не публикуйте его в репозитории, chat или issue.

Задайте токен для desktop process как `NEOGARA_GITHUB_TOKEN` (подойдут также `GH_TOKEN` или `GITHUB_TOKEN`). Например, в PowerShell:

```powershell
[Environment]::SetEnvironmentVariable('NEOGARA_GITHUB_TOKEN', '<read-only-token>', 'User')
```

Закройте все процессы Neogara и запустите packaged application заново: переменные, заданные после запуска, не меняют окружение уже работающего процесса. Token виден процессам того же пользователя; используйте минимально необходимые права и регулярно обновляйте token. На публичном репозитории эти переменные нужно снять, иначе приложение останется в приватном режиме.

### Signing keys и Actions secrets

Private ключи не коммитятся. В этом workspace локальная пара уже создана в игнорируемом `.updater-keys/`; на другой машине её можно создать заново:

```bash
mkdir -p .updater-keys
npx electron-builder create-update-key -o .updater-keys/electron-update-private.pem
npx tauri signer generate -w .updater-keys/tauri-updater.key
```

Публичный Tauri key находится в `src-tauri/tauri.conf.json` и должен совпадать с `.updater-keys/tauri-updater.key.pub`. Electron public key встраивается builder автоматически. Если создаёте новый Tauri key, замените `plugins.updater.pubkey` на содержимое нового `.pub` файла; старый приватный key при утере делает уже установленные обновления невозможными.

В GitHub → Settings → Secrets and variables → Actions добавьте repository secrets:

- `ELECTRON_BUILDER_UPDATE_SIGN_KEY` — base64 приватного PEM файла Electron, без переносов строк;
- `TAURI_SIGNING_PRIVATE_KEY` — всё содержимое приватного `.updater-keys/tauri-updater.key`;
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — только если при генерации Tauri key был задан пароль.

Например, из bash с настроенным GitHub CLI (значения не выводятся в chat):

```bash
gh secret set ELECTRON_BUILDER_UPDATE_SIGN_KEY --repo xenon-jpg/Neogara \
  < <(base64 .updater-keys/electron-update-private.pem | tr -d '\n')
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo xenon-jpg/Neogara \
  < .updater-keys/tauri-updater.key
```

В PowerShell можно использовать `--body ([Convert]::ToBase64String([IO.File]::ReadAllBytes('.updater-keys/electron-update-private.pem')))` и `--body (Get-Content -Raw .updater-keys/tauri-updater.key)`. Если CLI не имеет права записи secrets, добавьте значения через веб-интерфейс GitHub вручную.

### Release и первый update

Запустите **Actions → Windows installer → Run workflow** с `release_tag`, например `v0.2.0`. Release workflow требует оба signing secret, собирает Electron и Tauri NSIS installers, подписывает Electron `latest.yml` и Tauri update artifacts, и публикует manifest вместе с installer и blockmap. Tauri `latest.json` содержит подписи artifacts; отдельной подписи самого JSON не требуется. Для следующего update версия должна быть выше установленной: согласуйте `version` в `package.json`/lockfile, `src-tauri/tauri.conf.json` и `src-tauri/Cargo.toml` с `release_tag`.

Release собирается как draft и становится опубликованным только после загрузки обоих shells. Повторный запуск незавершённого draft разрешён; уже опубликованный tag нельзя перезаписать — используйте новый tag.

**Важно:** существующий release `v0.1.0` не имеет updater feed и не может быть retrofitted с автоматическими updates. Первый updater-enabled build нужно установить вручную один раз; только следующие Releases будут обновляться автоматически.

CI installers по-прежнему не подписаны Authenticode certificate, поэтому Windows SmartScreen может предупреждать. Electron update manifest подписан Ed25519; проверка Authenticode отключена только потому, что в CI нет certificate. Electron использует полный installer download с проверкой SHA-512: GitHub-провайдеры (особенно private) резолвят assets по API ID или release URL, поэтому filename-based blockmap URL для него не используется (`disableDifferentialDownload = true`). Tauri проверяет minisign signature перед установкой. CI дополнительно проверяет, что `app-update.yml` содержит публичный trust key и не содержит runtime token. Локальная установка Windows и end-to-end install update этим workflow не доказаны.

**Релиз без GitHub Actions.** Если минуты/биллинг GitHub Actions недоступны, релиз можно собрать и опубликовать локально на Windows-ПК: `powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Tag v0.4.0` (ключи берутся из локальной папки `.updater-keys\`, подробности — в шапке скрипта). На работу автообновления клиентов это не влияет: приложения проверяют GitHub Releases, а Actions нужен только для сборки.

## Тесты и сборка

```bash
npm test
npm run build
xvfb-run -a npm run test:e2e:electron
```

Тесты проверяют разбор адресов, поисковые URL, форматирование данных, полный рендер кадров, контроллер взгляда/моргания, сохранение и применение настроек, а также горячие клавиши. Electron E2E запускает настоящий native webview на локальном HTTP-fixture и проверяет navigation, reader, settings, tabs и download; это не доказывает interactive parity с Tauri. Production-сборка находится в `dist/`. Подробности и непокрытые сценарии — в [матрице parity](docs/native-parity.md).

## Структура

```text
src/
  App.tsx                 состояние вкладок, навигация и горячие клавиши
  components/StartPage.tsx стартовая страница
  components/CrimsonEye.tsx React Canvas-хост полного рендера
  components/Panels.tsx   история, закладки, загрузки и настройки
  lib/browser.ts          разбор URL и вспомогательные функции
  lib/settings.ts         валидные значения и сброс настроек
  lib/crimsonEyeRenderer.ts procedural 3D-рендер и OVERDRIVE
  lib/crimsonEyeController.ts взгляд, зрачок и моргание
  lib/crimsonEyeBlitter.ts multi-tone glyph LUT
  styles.css              оформление и темы
electron/
  main.cjs                окно, webview session, загрузки и блокировщик рекламы
  updater.cjs             автоматическая проверка и скачивание обновлений
  preload.cjs             контекстно-изолированный IPC bridge
```

## О приватности

История, закладки, настройки и восстановленные вкладки хранятся в `localStorage` профиля приложения. Neogara не отправляет их на собственный сервер. Инкогнито-вкладки не добавляются в историю и `neogara.tabs`; их cookies и site data живут в отдельной in-memory сессии и очищаются после закрытия последней приватной вкладки или окна. Внешние сайты получают обычные запросы браузера; для их содержимого действуют правила каждого сайта.
