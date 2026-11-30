<#
.SYNOPSIS
    aprilio 服务端启动脚本（Windows PowerShell 5.1+）

.DESCRIPTION
    做四件事：
      1. 切到脚本目录（保证 data/ 相对路径落在 server/ 下）
      2. 加载 server/.env 到当前进程环境变量（已存在的变量优先，便于临时覆盖）
      3. 检查 cargo 与端口占用
      4. 编译并启动服务

.PARAMETER Release
    用 release 构建启动（cargo run --release）。

.PARAMETER NoBuild
    不重新编译，直接运行已构建好的二进制。

.PARAMETER Check
    只打印配置摘要与环境检查结果，不启动服务。

.EXAMPLE
    .\start.ps1
    .\start.ps1 -Release
    .\start.ps1 -Check

.NOTES
    执行策略受限时用：
      powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
#>
param(
    [switch]$Release,
    [switch]$NoBuild,
    [switch]$Check
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

function Write-Step([string]$Message) {
    Write-Host "[aprilio] $Message" -ForegroundColor Cyan
}

function Write-Fail([string]$Message) {
    Write-Host "[aprilio] $Message" -ForegroundColor Red
}

# ---------- 1. 加载 .env ----------
$envFile = Join-Path $PSScriptRoot ".env"
if (Test-Path -LiteralPath $envFile) {
    $loaded = 0
    Get-Content -LiteralPath $envFile -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line.Length -eq 0) { return }
        if ($line.StartsWith("#")) { return }
        $index = $line.IndexOf("=")
        if ($index -lt 1) { return }

        $key = $line.Substring(0, $index).Trim()
        $value = $line.Substring($index + 1).Trim()
        if ($value.Length -ge 2) {
            $doubleQuoted = $value.StartsWith('"') -and $value.EndsWith('"')
            $singleQuoted = $value.StartsWith("'") -and $value.EndsWith("'")
            if ($doubleQuoted -or $singleQuoted) {
                $value = $value.Substring(1, $value.Length - 2)
            }
        }

        # 进程里已有的变量优先，方便临时覆盖 .env
        if (-not [Environment]::GetEnvironmentVariable($key, "Process")) {
            [Environment]::SetEnvironmentVariable($key, $value, "Process")
            $loaded++
        }
    }
    Write-Step "已加载 .env（$loaded 个变量）"
} else {
    Write-Warning "未找到 .env，使用内置默认值。可复制 .env.example 为 .env 再改。"
}

# ---------- 2. 检查 cargo ----------
$cargo = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $cargo) {
    Write-Fail "未找到 cargo。请先安装 Rust 工具链：https://rustup.rs"
    exit 1
}

# ---------- 3. 配置摘要 ----------
$bind = $env:APRILIO_SERVER_BIND
if (-not $bind) { $bind = "127.0.0.1:8787" }

$dbPath = $env:APRILIO_SERVER_DB
if (-not $dbPath) { $dbPath = "data/aprilio-server.db" }

$filesRoot = $env:APRILIO_SERVER_FILES
if (-not $filesRoot) { $filesRoot = "data/files" }

$origins = $env:APRILIO_WEB_ORIGINS
if (-not $origins) { $origins = "(未配置：开发态放开全部来源，生产必须配置)" }

$aiKey = $env:APRILIO_AI_API_KEY
if ($aiKey) {
    $head = $aiKey.Substring(0, [Math]::Min(3, $aiKey.Length))
    $aiState = "已配置（$head***）"
} else {
    $aiState = "未配置（Web 端 AI 调用会返回 503）"
}

$devCode = $env:APRILIO_EXPOSE_DEV_CODE
if (-not $devCode) { $devCode = "(跟随构建模式：debug 回显，release 不回显)" }

Write-Step "配置摘要"
Write-Host "  监听地址  : $bind"
Write-Host "  数据库    : $dbPath"
Write-Host "  同步文件  : $filesRoot"
Write-Host "  Web 来源  : $origins"
Write-Host "  AI 密钥   : $aiState"
Write-Host "  验证码回显: $devCode"
Write-Host "  构建模式  : $(if ($Release) { 'release' } else { 'debug' })"

if ($Check) {
    exit 0
}

# ---------- 4. 端口占用 ----------
$portText = ($bind -split ":")[-1]
$portNumber = 0
if ([int]::TryParse($portText, [ref]$portNumber)) {
    try {
        $listeners = Get-NetTCPConnection -LocalPort $portNumber -State Listen -ErrorAction Stop
        if ($listeners) {
            $pidText = ($listeners | Select-Object -First 1).OwningProcess
            Write-Warning "端口 $portNumber 已被占用（PID $pidText）。若启动失败请先释放该端口。"
        }
    } catch {
        # 部分系统没有 Get-NetTCPConnection，忽略检查
    }
}

# ---------- 5. 启动 ----------
if ($Release) { $profileDir = "release" } else { $profileDir = "debug" }
$binary = Join-Path $PSScriptRoot "target/$profileDir/aprilio-server.exe"

if ($NoBuild) {
    if (-not (Test-Path -LiteralPath $binary)) {
        Write-Fail "未找到已构建的二进制：$binary（去掉 -NoBuild 先编译一次）"
        exit 1
    }
    Write-Step "直接运行 $binary"
    Write-Step "健康检查：http://$bind/api/v1/health"
    & $binary
    exit $LASTEXITCODE
}

$cargoArgs = @("run", "--manifest-path", (Join-Path $PSScriptRoot "Cargo.toml"))
if ($Release) { $cargoArgs += "--release" }

Write-Step "启动：cargo $($cargoArgs -join ' ')"
Write-Step "健康检查：http://$bind/api/v1/health"
Write-Step "按 Ctrl+C 停止"
& cargo @cargoArgs
exit $LASTEXITCODE
