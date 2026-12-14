#!/usr/bin/env bash
# Runs inside `dbus-run-session`: an isolated virtual kwin_wayland instance and
# WebKitWebDriver, which launches the Tauri binary on demand. Everything lives
# under QA_PROFILE so the user's real desktop session and workspaces are untouched.
set -euo pipefail

: "${QA_PROFILE:?}" "${QA_LOG_DIR:?}" "${QA_PORT:?}" "${QA_SIZE:?}" "${QA_WAYLAND_DISPLAY:?}"

export HOME="$QA_PROFILE/home"
export XDG_CONFIG_HOME="$QA_PROFILE/config"
export XDG_DATA_HOME="$QA_PROFILE/data"
export XDG_CACHE_HOME="$QA_PROFILE/cache"
export XDG_STATE_HOME="$QA_PROFILE/state"
mkdir -p "$HOME/Documents" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME"

# Never inherit the host compositor so clients connect strictly to our virtual display.
unset HYPRLAND_INSTANCE_SIGNATURE WAYLAND_DISPLAY DISPLAY

QA_W="${QA_SIZE%x*}"
QA_H="${QA_SIZE#*x}"

kwin_wayland --virtual --width "$QA_W" --height "$QA_H" \
  --socket "$QA_WAYLAND_DISPLAY" --no-lockscreen >"$QA_LOG_DIR/kwin.log" 2>&1 &

for _ in $(seq 100); do
  [ -S "$XDG_RUNTIME_DIR/$QA_WAYLAND_DISPLAY" ] && break
  sleep 0.1
done
if [ ! -S "$XDG_RUNTIME_DIR/$QA_WAYLAND_DISPLAY" ]; then
  echo "kwin_wayland did not create its Wayland socket; see $QA_LOG_DIR/kwin.log" >&2
  exit 1
fi

if [ -n "${QA_COLOR_SCHEME:-}" ]; then
  gsettings set org.gnome.desktop.interface color-scheme "$QA_COLOR_SCHEME" || true
fi

export WAYLAND_DISPLAY="$QA_WAYLAND_DISPLAY"
export GDK_BACKEND=wayland
export XDG_CURRENT_DESKTOP=KDE
# tauri-runtime-wry only allows WebKit automation when this is set.
export TAURI_WEBVIEW_AUTOMATION=true

exec WebKitWebDriver --port="$QA_PORT" >"$QA_LOG_DIR/webdriver.log" 2>&1
