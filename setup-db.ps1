# Пересоздаёт локальную базу tasker и настраивает .env.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dbName = 'tasker'
$env:PGCLIENTENCODING = 'UTF8'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

function Fail($message) {
    Write-Host "`nОШИБКА: $message" -ForegroundColor Red
    exit 1
}

function Find-Tool($name) {
    $command = Get-Command $name -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    $found = Get-ChildItem "$env:ProgramFiles\PostgreSQL\*\bin\$name.exe" -ErrorAction SilentlyContinue |
        Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending |
        Select-Object -First 1
    if ($found) { return $found.FullName }
    # PostgreSQL могли установить в другую папку: путь берём из службы Windows
    foreach ($service in Get-CimInstance Win32_Service -Filter "Name LIKE 'postgres%'" -ErrorAction SilentlyContinue) {
        if ($service.PathName -match '^"?(.+?)\\pg_ctl(\.exe)?') {
            $path = Join-Path $Matches[1] "$name.exe"
            if (Test-Path $path) { return $path }
        }
    }
    Fail "Не найден $name.exe: на компьютере нет программ PostgreSQL (папка data без папки bin этого не заменяет). Установите PostgreSQL с компонентами 'PostgreSQL Server' и 'Command Line Tools' и запустите скрипт снова."
}

$psql = Find-Tool 'psql'
$dropdb = Find-Tool 'dropdb'
$createdb = Find-Tool 'createdb'
$connection = @('-h', 'localhost', '-p', '5432', '-U', 'postgres', '-w')

& $psql @connection -d postgres -q -t -c 'SELECT 1' | Out-Null
$userInfo = 'postgres'
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Без пароля подключиться не удалось.' -ForegroundColor Yellow
    $secure = Read-Host 'Введите пароль пользователя postgres (символы не отображаются)' -AsSecureString
    $plain = (New-Object Net.NetworkCredential('', $secure)).Password
    $env:PGPASSWORD = $plain
    & $psql @connection -d postgres -q -t -c 'SELECT 1' | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail 'Не удалось подключиться. Проверьте, что служба PostgreSQL запущена, а пароль верный.' }
    $userInfo = 'postgres:' + [Uri]::EscapeDataString($plain)
}

Write-Host "База '$dbName' будет УДАЛЕНА со всеми данными и создана заново. Восстановить старые данные будет нельзя." -ForegroundColor Yellow
if ((Read-Host "Чтобы продолжить, напишите YES") -cne 'YES') { Write-Host 'Отменено, ничего не изменено.'; exit 0 }

& $dropdb @connection --if-exists --force $dbName
if ($LASTEXITCODE -ne 0) { Fail 'Не удалось удалить базу.' }
& $createdb @connection -E UTF8 -T template0 $dbName
if ($LASTEXITCODE -ne 0) { Fail 'Не удалось создать базу.' }
foreach ($file in 'ebobo_2.sql', 'db\seed.sql') {
    & $psql @connection -d $dbName -q -v ON_ERROR_STOP=1 -f (Join-Path $root $file)
    if ($LASTEXITCODE -ne 0) { Fail "Не удалось выполнить $file." }
}

$uploads = Join-Path $root 'uploads'
New-Item -ItemType Directory -Force $uploads | Out-Null
Copy-Item (Join-Path $root 'db\demo-photos\*.webp') $uploads -Force

# .env: меняем адрес базы и, если нужно, секрет; остальные строки сохраняем
$envPath = Join-Path $root '.env'
if (Test-Path $envPath) { Copy-Item $envPath "$envPath.bak" -Force }
else { Copy-Item (Join-Path $root '.env.example') $envPath }
$lines = @([IO.File]::ReadAllLines($envPath) | Where-Object { $_ -notmatch '^\s*DATABASE_URL\s*=' })
$secretOk = $lines | Where-Object { $_ -match '^\s*JWT_SECRET\s*=\s*["'']?(?!replace-with-)[^"''\s]{32,}' }
if (-not $secretOk) {
    $bytes = New-Object byte[] 48
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $lines = @($lines | Where-Object { $_ -notmatch '^\s*JWT_SECRET\s*=' })
    $lines += 'JWT_SECRET=' + ([Convert]::ToBase64String($bytes) -replace '[+/=]', 'x')
}
$lines = @("DATABASE_URL=postgresql://$userInfo@localhost:5432/$dbName") + $lines
[IO.File]::WriteAllLines($envPath, [string[]]$lines, (New-Object Text.UTF8Encoding($false)))

if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    Write-Host 'Устанавливаю зависимости...'
    Push-Location $root
    & npm.cmd install
    $code = $LASTEXITCODE
    Pop-Location
    if ($code -ne 0) { Fail 'npm install завершился с ошибкой.' }
}

Write-Host "`nГотово. База '$dbName' создана." -ForegroundColor Green
Write-Host 'Демо-аккаунты и пароль указаны в начале файла db\seed.sql.'
Write-Host 'Запуск backend:  npm.cmd start   (в папке tasker_backend)'
Write-Host 'Запуск frontend: npm.cmd run dev (в папке tasker)'
