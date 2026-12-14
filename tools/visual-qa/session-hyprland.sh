#!/usr/bin/env bash
# Hyprland twin of session.sh. Runs inside `dbus-run-session`: a private headless
# Hyprland (Aquamarine `headless` backend, one virtual output) and WebKitWebDriver,
# which launches the Tauri binary on demand. Everything lives under QA_PROFILE, so
# the user's real Hyprland session, config and workspaces are untouched.
set -euo pipefail

: "${QA_PROFILE:?}" "${QA_LOG_DIR:?}" "${QA_PORT:?}" "${QA_SIZE:?}" "${QA_WAYLAND_DISPLAY:?}"

export HOME="$QA_PROFILE/home"
export XDG_CONFIG_HOME="$QA_PROFILE/config"
export XDG_DATA_HOME="$QA_PROFILE/data"
export XDG_CACHE_HOME="$QA_PROFILE/cache"
export XDG_STATE_HOME="$QA_PROFILE/state"
mkdir -p "$HOME/Documents" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME"

# Never inherit the host compositor: otherwise Hyprland nests in it or hyprctl hits the real one.
unset HYPRLAND_INSTANCE_SIGNATURE WAYLAND_DISPLAY DISPLAY

OUT=nevo-qa
LUA="$QA_PROFILE/hyprland.lua"
CONF="$QA_PROFILE/hyprland.conf"
# Hyprland >= 0.55 reads Lua; older builds read hyprlang. Float every window so
# WebDriver `resize` works (tiled windows always fill the output).
cat >"$LUA" <<EOF
hl.config({ misc = { disable_hyprland_logo = true, disable_splash_rendering = true }, animations = { enabled = false } })
hl.monitor({ output = "$OUT", mode = "${QA_SIZE}@60", position = "0x0", scale = 1 })
hl.window_rule({ match = { class = ".*" }, float = true })
hl.window_rule({ match = { class = ".*" }, center = true })
EOF
cat >"$CONF" <<EOF
misc {
  disable_hyprland_logo = true
  disable_splash_rendering = true
}
animations {
  enabled = false
}
monitor = $OUT, ${QA_SIZE}@60, 0x0, 1
windowrule = float, class:.*
windowrule = center, class:.*
EOF
if Hyprland --verify-config -c "$LUA" >/dev/null 2>&1; then CFG="$LUA"; else CFG="$CONF"; fi

AQ_BACKENDS=headless WLR_RENDERER_ALLOW_SOFTWARE=1 \
  Hyprland -c "$CFG" >"$QA_LOG_DIR/hyprland.log" 2>&1 &

# The private runtime dir holds exactly one instance, so globbing is unambiguous.
SOCK=
for _ in $(seq 100); do
  SOCK=$(ls -d "$XDG_RUNTIME_DIR"/hypr/*/.socket.sock 2>/dev/null | head -1 || true)
  [ -n "$SOCK" ] && break
  sleep 0.1
done
if [ -z "$SOCK" ]; then
  echo "Hyprland did not start; see $QA_LOG_DIR/hyprland.log" >&2
  exit 1
fi
export HYPRLAND_INSTANCE_SIGNATURE=$(basename "$(dirname "$SOCK")")

for _ in $(seq 100); do hyprctl version >/dev/null 2>&1 && break; sleep 0.1; done
hyprctl output create headless "$OUT" >/dev/null

WL=
for _ in $(seq 100); do
  WL=$(cd "$XDG_RUNTIME_DIR" && ls -d wayland-* 2>/dev/null | grep -v '\.lock$' | head -1 || true)
  [ -n "$WL" ] && [ -S "$XDG_RUNTIME_DIR/$WL" ] && break
  sleep 0.1
done
if [ -z "$WL" ]; then
  echo "Hyprland did not create its Wayland socket; see $QA_LOG_DIR/hyprland.log" >&2
  exit 1
fi

if [ -n "${QA_COLOR_SCHEME:-}" ]; then
  gsettings set org.gnome.desktop.interface color-scheme "$QA_COLOR_SCHEME" || true
fi

export WAYLAND_DISPLAY="$WL"
export GDK_BACKEND=wayland
export XDG_CURRENT_DESKTOP=Hyprland
export TAURI_WEBVIEW_AUTOMATION=true

exec WebKitWebDriver --port="$QA_PORT" >"$QA_LOG_DIR/webdriver.log" 2>&1
