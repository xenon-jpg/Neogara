# Neogara

Neogara — быстрый десктопный браузер с нативными webview-вкладками и спокойным, современным интерфейсом. Проект начинается с нуля и не требует внешнего backend-сервиса.

## Что уже работает

- несколько вкладок с переключением, закрытием и восстановлением после перезапуска;
- инкогнито-вкладки в Electron desktop-версии с изолированной in-memory cookie-сессией: приватная история, вкладки и данные сессии не сохраняются, а после закрытия последней приватной вкладки очищаются; Tauri использует отдельный process-specific profile и native incognito где поддерживается, но не обещает идентичную изоляцию;
- настоящая навигация через Electron `<webview>` в desktop-версии;
- адресная строка: URL, домены и поисковые запросы;
- поиск по Brave Search (по умолчанию), Яндексу, Google или DuckDuckGo;
- кнопки назад, вперёд, обновления и домашней страницы;
- история с поиском и очисткой;
- закладки, панель закладок и горячая клавиша `Ctrl+D`;
- загрузка файлов в системную папку «Загрузки» и панель прогресса;
- тёмная, светлая и системная темы, настройки поисковой системы;
- локально встроенный Google Sans с кириллицей (OFL, лицензия в `public/fonts/GoogleSans-OFL.txt`);
- настройки с разделами: приватность, история, вкладки, загрузки, горячие клавиши и сброс параметров; сохранённые значения проверяются и применяются при перезапуске;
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
  preload.cjs             контекстно-изолированный IPC bridge
```

## О приватности

История, закладки, настройки и восстановленные вкладки хранятся в `localStorage` профиля приложения. Neogara не отправляет их на собственный сервер. Инкогнито-вкладки не добавляются в историю и `neogara.tabs`; их cookies и site data живут в отдельной in-memory сессии и очищаются после закрытия последней приватной вкладки или окна. Внешние сайты получают обычные запросы браузера; для их содержимого действуют правила каждого сайта.
