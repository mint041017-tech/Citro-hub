#!/usr/bin/env bash
# 在 Windows 开发机上跑 Rust 检查与测试。
#
# 背景
# ----
# 这台开发机没有 MSVC C++ 工具链（`link.exe` 只会解析到 Git 自带的 coreutils），
# 所以默认的 `x86_64-pc-windows-msvc` 工具链在**链接**阶段就失败：
#
#     note: `link.exe` returned an unexpected error
#           link: extra operand ...
#
# `cargo check` / `clippy` / `fmt` 不链接，所以在 msvc 下也能跑；只有 `test`
# 需要真正的链接器。
#
# 解决办法
# --------
# 用 MinGW-w64（WinLibs，UCRT 运行时）+ GNU 工具链，无需管理员权限：
#
#     winget install --id BrechtSanders.WinLibs.POSIX.UCRT --source winget --scope user
#     rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal
#
# WinGet 会把 gcc.exe 放进 %LOCALAPPDATA%\Microsoft\WinGet\Links（本来就在用户 PATH 里），
# 所以只需要切到 GNU 工具链即可。
#
# 用法
# ----
#   bash scripts/rust-check.sh            # fmt + clippy + test
#   bash scripts/rust-check.sh test       # 只跑 test
#   bash scripts/rust-check.sh clippy     # 只跑 clippy
#
# 在 CI（Linux）上这个脚本会直接走默认工具链，行为与 rust-ci.yml 一致。
set -euo pipefail

cd "$(dirname "$0")/.."
cd server-rust

export PATH="${HOME}/.cargo/bin:${LOCALAPPDATA:-}/Microsoft/WinGet/Links:${PATH}"

# 选工具链：Windows 上优先 GNU（有 MinGW 时），其余平台用默认。
TOOLCHAIN_ARGS=()
if [ "${OS:-}" = "Windows_NT" ] || [ -n "${LOCALAPPDATA:-}" ]; then
  if command -v gcc >/dev/null 2>&1 && \
     rustup toolchain list | grep -q '^stable-x86_64-pc-windows-gnu'; then
    TOOLCHAIN_ARGS=(+"stable-x86_64-pc-windows-gnu")
  else
    cat >&2 <<'EOF'
[x] Windows 上找不到可用的链接器。

    cargo test 需要 C 工具链。二选一：

    A. 免管理员（推荐，本仓库用这套验证过）：
         winget install --id BrechtSanders.WinLibs.POSIX.UCRT --source winget --scope user
         rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal

    B. 装 Visual Studio「使用 C++ 的桌面开发」工作负载，之后直接用默认 msvc 工具链。

    只想验证代码正确性、不跑测试的话：bash scripts/rust-check.sh clippy
EOF
    exit 1
  fi
fi

run() {
  printf '\033[1;34m==>\033[0m cargo %s\n' "$*"
  cargo "${TOOLCHAIN_ARGS[@]}" "$@"
}

target="${1:-all}"
case "$target" in
  fmt)     run fmt --all --check ;;
  clippy)  run clippy --all-targets -- -D warnings ;;
  test)    run test ;;
  all)
    run fmt --all --check
    run clippy --all-targets -- -D warnings
    run test
    ;;
  *) echo "unknown target: $target (fmt|clippy|test|all)" >&2; exit 2 ;;
esac